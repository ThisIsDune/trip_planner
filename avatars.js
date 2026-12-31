// The "Little travelers" avatar set (design/avatars.html): 22 inline-SVG faces, a stable default per user, and
// the key a person picks in Account. Pure, so it runs in Node tests.

const INK = '#182e25';
const BG = { mist: '#e5ede2', blue: '#dbe7f3', plum: '#ece2f0', green: '#d9efe6', sand: '#f3d9a8', peach: '#fbe3d3', butter: '#f6ecc4', rose: '#f6dde0' };
const SKIN = { pale: '#f5d7bf', light: '#f1c9a5', tan: '#d9a27a', mid: '#c68e63', brown: '#b07a52', deep: '#8a5a3b' };
const HAIR = { black: '#1e1612', dark: '#2a1d14', brown: '#5a3a24', chestnut: '#7a4526', auburn: '#9a4a24', blonde: '#d9b45a', grey: '#b9b2a6', red: '#b8502a' };

// Head at (20,18) r8.2, shoulders from y29. `back` draws behind the body, `front` over the head, `extra` over the face.
const person = (bg, skin, shirt, { back = '', front = '', extra = '', blush = false } = {}) =>
  `<svg viewBox="0 0 40 40" focusable="false"><rect width="40" height="40" fill="${bg}"/>${back}` +
  `<path d="M5 41Q5 29 20 29Q35 29 35 41Z" fill="${shirt}"/><rect x="17.3" y="23" width="5.4" height="7" rx="2" fill="${skin}"/>` +
  `<circle cx="20" cy="18" r="8.2" fill="${skin}"/>${front}` +
  (blush ? '<circle cx="15.6" cy="21.6" r="1.3" fill="#e88a8a" opacity=".45"/><circle cx="24.4" cy="21.6" r="1.3" fill="#e88a8a" opacity=".45"/>' : '') +
  `<circle cx="17" cy="19" r="1.05" fill="${INK}"/><circle cx="23" cy="19" r="1.05" fill="${INK}"/>` +
  `<path d="M18.3 22.2Q20 23.4 21.7 22.2" fill="none" stroke="${INK}" stroke-width="1.1" stroke-linecap="round"/>${extra}</svg>`;

const longBack = c => `<path d="M10.6 19Q10.6 8 20 8Q29.4 8 29.4 19V31H10.6Z" fill="${c}"/>`;
const bobBack = c => `<path d="M10.6 24Q10.2 8.4 20 8.4Q29.8 8.4 29.4 24Z" fill="${c}"/>`;
const sideFringe = c => `<path d="M11.8 17Q13 9.6 20 9.6Q27 9.6 28.2 17Q22 12.4 11.8 17Z" fill="${c}"/>`;
const partFringe = c => `<path d="M11.8 17.2Q11.6 8.8 20 8.8Q28.4 8.8 28.2 17.2Q27 12.2 20 11.6Q13 12.2 11.8 17.2Z" fill="${c}"/>`;
const shortCrop = c => `<path d="M11.8 17Q11.5 8.6 20 8.6Q28.5 8.6 28.2 17Q25.5 12.6 20 13.2Q14.5 12.6 11.8 17Z" fill="${c}"/>`;
const dots = (c, points, r) => points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}"/>`).join('');
const glasses = `<circle cx="17" cy="19" r="2.5" fill="none" stroke="${INK}" stroke-width=".9"/><circle cx="23" cy="19" r="2.5" fill="none" stroke="${INK}" stroke-width=".9"/><path d="M19.5 19H20.5" stroke="${INK}" stroke-width=".9"/>`;

// Keys are stored in the database, so never rename one; add new faces at the end.
export const AVATARS = [
  { key: 'long', name: ['Long hair', '长发'], svg: person(BG.rose, SKIN.tan, '#9b3b4c', { back: longBack(HAIR.brown), front: sideFringe(HAIR.brown), blush: true }) },
  { key: 'ponytail', name: ['Ponytail', '马尾'], svg: person(BG.blue, SKIN.light, '#2d5b8a', {
    back: `<path d="M26 11Q35 12.5 33 27Q31 21 26.5 17.5Z" fill="${HAIR.chestnut}"/>`,
    front: `<path d="M11.8 17Q11.6 8.8 20 8.8Q28.4 8.8 28.2 17Q24 11.5 16 13.5Q13 14.5 11.8 17Z" fill="${HAIR.chestnut}"/><circle cx="27.6" cy="12.4" r="1.5" fill="#e05a7a"/>`, blush: true }) },
  { key: 'bob', name: ['Bob', '波波头'], svg: person(BG.butter, SKIN.pale, '#3f6f8f', { back: bobBack(HAIR.dark),
    front: `<path d="M12 16.2Q12 9.4 20 9.4Q28 9.4 28 16.2Z" fill="${HAIR.dark}"/>`, blush: true }) },
  { key: 'bun', name: ['Bun', '丸子头'], svg: person(BG.green, SKIN.deep, '#1d6b4f', { back: `<circle cx="20" cy="8.2" r="4.4" fill="${HAIR.black}"/>`,
    front: `<path d="M11.8 17.5Q11.5 9.2 20 9.2Q28.5 9.2 28.2 17.5Q24 12 20 12Q16 12 11.8 17.5Z" fill="${HAIR.black}"/>` }) },
  { key: 'pigtails', name: ['Pigtails', '双马尾'], svg: person(BG.peach, SKIN.light, '#e0864a', { back: dots(HAIR.auburn, [[9.6, 20], [30.4, 20]], 4.2),
    front: partFringe(HAIR.auburn) + '<circle cx="11.6" cy="17.6" r="1.3" fill="#f7c948"/><circle cx="28.4" cy="17.6" r="1.3" fill="#f7c948"/>', blush: true }) },
  { key: 'braids', name: ['Braids', '麻花辫'], svg: person(BG.plum, SKIN.brown, '#6e3f73', {
    back: [21, 24.5, 28, 31.5].map(y => `<ellipse cx="11.6" cy="${y}" rx="2.3" ry="2" fill="${HAIR.black}"/><ellipse cx="28.4" cy="${y}" rx="2.3" ry="2" fill="${HAIR.black}"/>`).join(''),
    front: partFringe(HAIR.black) }) },
  { key: 'space-buns', name: ['Space buns', '双丸子头'], svg: person(BG.mist, SKIN.mid, '#19533a', { back: dots(HAIR.dark, [[13.4, 9.4], [26.6, 9.4]], 3.8), front: partFringe(HAIR.dark), blush: true }) },
  { key: 'hijab', name: ['Hijab', '头巾'], svg: person(BG.sand, SKIN.tan, '#7a4f1d', {
    back: '<path d="M9.5 24Q9 7.2 20 7.2Q31 7.2 30.5 24Q31 30 34 33H6Q9 30 9.5 24Z" fill="#2d8a7a"/>',
    front: '<path d="M12.6 24.6Q20 30.6 27.4 24.6L28.6 30Q20 34.4 11.4 30Z" fill="#2d8a7a"/>', blush: true }) },
  { key: 'afro-puff', name: ['Afro puff', '蓬蓬发'], svg: person(BG.butter, SKIN.deep, '#c2553a', { back: `<circle cx="20" cy="12.6" r="11.4" fill="${HAIR.black}"/>`,
    front: `<path d="M12.4 15Q14 10.8 20 10.8Q26 10.8 27.6 15Q20 12.6 12.4 15Z" fill="${HAIR.black}"/><path d="M12.4 13.4Q20 9.6 27.6 13.4" fill="none" stroke="#f7c948" stroke-width="1.6"/>` }) },
  { key: 'wavy', name: ['Wavy hair', '波浪卷'], svg: person(BG.green, SKIN.pale, '#5f8f74', {
    back: dots(HAIR.blonde, [[11, 13], [10, 18], [10.6, 23], [11.4, 28], [29, 13], [30, 18], [29.4, 23], [28.6, 28], [20, 9]], 3.6),
    front: sideFringe(HAIR.blonde), blush: true }) },
  { key: 'headband', name: ['Headband', '发箍'], svg: person(BG.blue, SKIN.mid, '#2d5b8a', { back: longBack(HAIR.dark),
    front: partFringe(HAIR.dark) + '<path d="M11.9 14.6Q20 8.4 28.1 14.6" fill="none" stroke="#e05a7a" stroke-width="2" stroke-linecap="round"/>', blush: true }) },
  { key: 'flower', name: ['Flower', '戴花'], svg: person(BG.rose, SKIN.light, '#b8607a', { back: longBack(HAIR.black),
    front: sideFringe(HAIR.black) + dots('#fff', [[27.4, 10], [29.6, 11.6], [28.8, 14.2], [26, 14.2], [25.2, 11.6]], 1.5) + '<circle cx="27.4" cy="12.3" r="1.2" fill="#f7c948"/>', blush: true }) },
  { key: 'sun-hat', name: ['Sun hat', '遮阳帽'], svg: person(BG.butter, SKIN.pale, '#e0864a', { back: longBack(HAIR.red),
    front: `<path d="M12 18Q13 13 20 13Q27 13 28 18Q24 15.5 20 15.5Q16 15.5 12 18Z" fill="${HAIR.red}"/>` +
      '<ellipse cx="20" cy="13.4" rx="13.5" ry="3.2" fill="#e8c66a"/><path d="M13.5 13.4Q13.5 5.8 20 5.8Q26.5 5.8 26.5 13.4Z" fill="#e8c66a"/><rect x="13.6" y="10.6" width="12.8" height="2.2" fill="#c2553a"/>', blush: true }) },
  { key: 'glasses', name: ['Glasses', '眼镜'], svg: person(BG.plum, SKIN.light, '#6e3f73', { back: bobBack(HAIR.chestnut), front: sideFringe(HAIR.chestnut), extra: glasses }) },
  { key: 'short', name: ['Short hair', '短发'], svg: person(BG.blue, SKIN.light, '#2d5b8a', { front: shortCrop('#3a2a20') }) },
  { key: 'curly', name: ['Curly', '小卷毛'], svg: person(BG.sand, SKIN.brown, '#19533a', {
    front: dots(HAIR.dark, [[12.5, 14], [14.5, 10.5], [18, 8.6], [22, 8.6], [25.5, 10.5], [27.5, 14], [12, 17.2], [28, 17.2]], 3.4) }) },
  { key: 'cap', name: ['Cap', '棒球帽'], svg: person(BG.peach, SKIN.brown, '#3f6f8f', {
    front: '<path d="M11.8 15.5Q11.8 8 20 8Q28.2 8 28.2 15.5Z" fill="#c2553a"/><path d="M26 14.2Q32 13.6 34.5 15.6Q30.5 17 26 16Z" fill="#a3402a"/>' }) },
  { key: 'beanie', name: ['Beanie', '毛线帽'], svg: person(BG.plum, SKIN.mid, '#6e3f73', {
    front: '<path d="M11.8 15Q11.8 7 20 7Q28.2 7 28.2 15Z" fill="#e0b94a"/><rect x="11.2" y="13.4" width="17.6" height="3.4" rx="1.7" fill="#c99a2a"/><circle cx="20" cy="6.2" r="2.4" fill="#fff"/>' }) },
  { key: 'beard', name: ['Beard', '胡子'], svg: person(BG.green, SKIN.tan, '#53665c', { front: shortCrop(HAIR.brown) +
    `<path d="M11.9 18.6Q12 27.6 20 28.4Q28 27.6 28.1 18.6Q27 23.6 24 24.2Q20 22.6 16 24.2Q13 23.6 11.9 18.6Z" fill="${HAIR.brown}"/>` }) },
  { key: 'shades', name: ['Sunglasses', '墨镜'], svg: person(BG.mist, SKIN.light, '#53665c', {
    front: `<path d="M12.5 14Q13.5 10 20 10Q26.5 10 27.5 14Q24 12.3 20 12.3Q16 12.3 12.5 14Z" fill="${HAIR.grey}"/>`,
    extra: `<rect x="14" y="17" width="5.2" height="3.6" rx="1.5" fill="${INK}"/><rect x="20.8" y="17" width="5.2" height="3.6" rx="1.5" fill="${INK}"/><path d="M19.2 18.2H20.8" stroke="${INK}" stroke-width="1"/>` }) },
  { key: 'headphones', name: ['Headphones', '耳机'], svg: person(BG.rose, SKIN.deep, '#9b3b4c', { front: shortCrop(HAIR.black) +
    '<path d="M11 19Q11 7.4 20 7.4Q29 7.4 29 19" fill="none" stroke="#3d4a52" stroke-width="1.8"/><rect x="9.4" y="16.4" width="3.6" height="6" rx="1.6" fill="#e05a5a"/><rect x="27" y="16.4" width="3.6" height="6" rx="1.6" fill="#e05a5a"/>' }) },
  { key: 'specs', name: ['Round specs', '圆框眼镜'], svg: person(BG.butter, SKIN.pale, '#1d6b4f', {
    front: `<path d="M12 15Q13 9.8 20 9.8Q27 9.8 28 15Q26.6 12 20 12Q13.4 12 12 15Z" fill="${HAIR.blonde}"/>`, extra: glasses }) },
];

const byKey = new Map(AVATARS.map(avatar => [avatar.key, avatar]));
export const isAvatarKey = key => byKey.has(key);

// FNV-1a over the seed (a user id), so a person's default face is the same on every trip and device.
export function defaultAvatar(seed) {
  if (!seed) return null;
  let hash = 0x811c9dc5;
  for (const char of String(seed)) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193) >>> 0;
  return AVATARS[hash % AVATARS.length].key;
}

// The face to show: the person's choice when this app knows it, else their default, else null (show a letter).
export const resolveAvatar = (chosen, seed) => (isAvatarKey(chosen) ? chosen : defaultAvatar(seed));
export const avatarSvg = key => byKey.get(key)?.svg ?? '';
export const avatarName = (key, locale) => byKey.get(key)?.name[locale === 'zh-Hans' ? 1 : 0] ?? '';
