import sharp from 'sharp';

const POS = {
  'top-left': (w, tw, th) => [20 + tw / 2, 20 + th / 2],
  'top-center': (w, tw, th) => [w / 2, 20 + th / 2],
  'top-right': (w, tw, th) => [w - 20 - tw / 2, 20 + th / 2],
  'center': (w, tw, th, h) => [w / 2, h / 2 + th / 2],
  'bottom-left': (w, tw, th, h) => [20 + tw / 2, h - 20],
  'bottom-center': (w, tw, th, h) => [w / 2, h - 20],
  'bottom-right': (w, tw, th, h) => [w - 20 - tw / 2, h - 20],
  'left': (w, tw, th, h) => [20 + tw / 2, h / 2 + th / 2],
  'right': (w, tw, th, h) => [w - 20 - tw / 2, h / 2 + th / 2],
};

function svgText(text, x, y, cfg) {
  const fontSize = Number(cfg.fontSize) || 24;
  const rot = Number(cfg.rotation) || 0;
  let s = `<text x="${x}" y="${y}" font-family="${cfg.fontFamily || 'Arial'}" font-size="${fontSize}" fill="${cfg.color || '#FFFFFF'}" opacity="${Number(cfg.opacity ?? 0.7)}" font-weight="bold"`;
  if (rot) s += ` transform="rotate(${rot}, ${x}, ${y})"`;
  if (cfg.shadow !== false) s += ` stroke="#000000" stroke-width="2" paint-order="stroke"`;
  return s + `>${escapeXml(text)}</text>`;
}
function escapeXml(s) { return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]); }

export async function addImageWatermark(buffer, cfg) {
  if (!cfg || !cfg.enabled || !cfg.text) return buffer;
  try {
    const img = sharp(buffer);
    const meta = await img.metadata();
    const w = meta.width || 800, h = meta.height || 600;
    const fontSize = Number(cfg.fontSize) || 24;
    const tw = String(cfg.text).length * fontSize * 0.55;
    const th = fontSize * 1.2;
    const positions = [];
    const mode = cfg.mode || 'single';
    if (mode === 'tile') {
      const stepX = tw + 60, stepY = th + 60;
      for (let y = 40; y < h; y += stepY) for (let x = 40; x < w; x += stepX) positions.push([x, y, Math.round(Math.random() * 30 - 15)]);
    } else if (mode === 'corners') {
      positions.push([20 + tw / 2, 20 + th / 2], [w - 20 - tw / 2, 20 + th / 2], [20 + tw / 2, h - 20], [w - 20 - tw / 2, h - 20], [w / 2, h / 2]);
    } else {
      const fn = POS[cfg.position || 'bottom-right'] || POS['bottom-right'];
      const [x, y] = fn(w, tw, th, h);
      positions.push([x, y, Number(cfg.rotation) || 0]);
    }
    const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${positions.map(([x, y, rot]) => svgText(cfg.text, x, y, { ...cfg, rotation: rot })).join('')}</svg>`;
    return await img.composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).toBuffer();
  } catch (err) {
    return buffer;
  }
}

export function addTextWatermark(text, cfg) {
  if (!cfg || !cfg.enabled || !cfg.text) return text;
  const mark = `<code>${escapeXml(cfg.text)}</code>`;
  if (cfg.position === 'top' || cfg.position === 'top-left' || cfg.mode === 'top') return `${mark}\n\n${text}`;
  return `${text}\n\n- - - - - - - - - - - -\n${mark}`;
}
