// 노션의 묵상 페이지를 읽어 성경앱 형식으로 돌려줍니다.
// 각 날짜의 묵상은 그날 아침 6시(한국 시간)부터 공개합니다.
// NOTION_TOKEN(Vercel 설정에만 넣습니다)이 있으면 노션을 직접 읽고,
// 없으면 함께 올린 _meditations.json(노션에서 옮겨 둔 사본)을 씁니다.

// 해가 바뀌면 새 상위 페이지를 여기에 추가합니다.
const SOURCES = [
  { year: 2027, pageId: '448a8c5b-e3f8-814e-8237-cca1f5bee723', series: '우리도 잠잠하지 않겠습니다' },
];
const RECENT = 40;
const ICONS = { '성경속으로': '💡', '묵상': '🌱', '오늘 해야 할 일': '🏡', '기도': '🙏' };
const cache = new Map();
const saved = require('./_meditations.json');

async function children(id, token) {
  const blocks = [];
  let cursor = '';
  do {
    const url = `https://api.notion.com/v1/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`;
    let res;
    for (let i = 0; i < 4; i++) {
      res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'Notion-Version': '2022-06-28' } });
      if (res.status !== 429) break;
      await new Promise(r => setTimeout(r, 1000 * Number(res.headers.get('retry-after') || 1)));
    }
    if (!res.ok) throw new Error(`notion ${res.status}`);
    const json = await res.json();
    blocks.push(...json.results);
    cursor = json.has_more ? json.next_cursor : '';
  } while (cursor);
  return blocks;
}

// 공유 페이지가 본문을 HTML로 넣으므로 꺾쇠는 바꿔 둡니다.
const text = b => (b[b.type]?.rich_text || []).map(t => t.plain_text).join('').replace(/</g, '〈').replace(/>/g, '〉').trim();

function toMeditation(entry, blocks) {
  let ref = null, source = '', prev = '';
  const parts = [];
  for (const b of blocks) {
    const t = text(b);
    if (b.type.startsWith('heading_')) {
      const m = t.match(/^성경읽기\s*:\s*(.+?)\s+(\d+):(\d+)(?:\s*[~\-]\s*(\d+))?(.*)$/);
      if (m) {
        const extra = m[5].match(/\(([^)]+)\)/);
        const where = t.replace(/^성경읽기\s*:\s*/, '').replace(/\s*\([^)]*\)\s*$/, '');
        source = `${where}${extra ? `, ${extra[1]}` : ''}`;
        ref = { book: m[1], chapter: +m[2], verseStart: +m[3], verseEnd: +(m[4] || m[3]) };
        parts.push('📖 성경읽기');
      } else {
        // 성경 본문이 끝나는 자리에 출처를 한 번 적습니다.
        if (source) { parts.push(source); source = ''; }
        parts.push(`\n${ICONS[t] || '▪'} ${t}`);
      }
    } else if (t) {
      if (b.type === 'paragraph' && prev === 'paragraph') parts.push('');
      parts.push(t);
    }
    if (t) prev = b.type;
  }
  if (!ref) return null;
  return { id: `notion-${entry.id}`, date: entry.date, title: entry.title, series: entry.series, content: parts.join('\n'), ...ref };
}

// 한국 시간 새벽 6시에 날짜가 넘어갑니다.
const openDate = (now = Date.now()) => new Date(now + (9 - 6) * 3600 * 1000).toISOString().slice(0, 10);

async function load(token, now) {
  const until = openDate(now);
  const entries = [];
  for (const source of SOURCES) {
    for (const b of await children(source.pageId, token)) {
      if (b.type !== 'child_page') continue;
      const m = b.child_page.title.match(/^\s*(\d{1,2})\/(\d{1,2})\s*(?:\([^)]*\))?\s*(.+)$/);
      if (!m) continue;
      const date = `${source.year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
      if (date <= until) entries.push({ id: b.id, edited: b.last_edited_time, date, title: m[3].trim(), series: source.series });
    }
  }
  entries.sort((a, b) => b.date.localeCompare(a.date));
  const recent = entries.slice(0, RECENT);
  const out = [];
  for (let i = 0; i < recent.length; i += 3) {
    out.push(...await Promise.all(recent.slice(i, i + 3).map(async entry => {
      const key = `${entry.id}:${entry.edited}`;
      // 노션의 수정 시각은 분 단위라, 방금 고친 글은 다시 읽습니다.
      const fresh = Date.now() - Date.parse(entry.edited) < 120000;
      if (!fresh && cache.has(key)) return cache.get(key);
      const med = toMeditation(entry, await children(entry.id, token));
      cache.set(key, med);
      return med;
    })));
  }
  return out.filter(Boolean);
}

module.exports = async (req, res) => {
  const token = process.env.NOTION_TOKEN;
  if (!token) {
    const until = openDate();
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ meditations: saved.filter(m => m.date <= until).slice(0, RECENT) });
  }
  try {
    const meditations = await load(token);
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    res.status(200).json({ meditations });
  } catch (e) {
    console.error(e.message);
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ meditations: [] });
  }
};
module.exports.load = load;
module.exports.openDate = openDate;
module.exports.toMeditation = toMeditation;
