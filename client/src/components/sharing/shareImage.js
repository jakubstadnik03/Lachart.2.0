/**
 * SVG markup → picture → share sheet. Used by every screen that hands the
 * athlete an image: the activity share sheet and the year in sport.
 */
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Filesystem, Directory } from '@capacitor/filesystem';

function ensureSvgNamespaces(xml) {
  // Ensure xmlns is present — Safari refuses to load otherwise.
  if (!/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/.test(xml)) {
    xml = xml.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
  }
  if (!/\sxmlns:xlink="/.test(xml)) {
    xml = xml.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ');
  }
  // Strip xmlns:NS1 garbage React occasionally leaves behind on nested SVGs
  xml = xml.replace(/xmlns:NS\d+="[^"]*"\s*/g, '').replace(/NS\d+:/g, '');
  return xml;
}

/** Decode SVG markup into an <img> that can be drawn on a canvas. */
export async function loadSvgImage(rawMarkup) {
  // Use UTF-8 data URL — avoids the URL.createObjectURL → blob race
  // condition I saw on iOS where the Image onload sometimes never fires.
  const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ensureSvgNamespaces(rawMarkup));
  const img = new Image();
  img.crossOrigin = 'anonymous';
  // Race the load against a 6 s timeout. Some iOS WKWebView builds silently
  // hang on Image.src for SVGs with certain text declarations — without the
  // race, the share button would just spin forever with no visible error.
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('SVG render timed out (6 s)')), 6000);
    img.onload = () => { clearTimeout(t); resolve(); };
    img.onerror = () => { clearTimeout(t); reject(new Error('Image decode failed')); };
    img.src = dataUrl;
  });
  return img;
}

/** One opaque PNG from SVG markup. */
export async function svgToPng(rawMarkup, { width, height, background }) {
  const img = await loadSvgImage(rawMarkup);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  const blob = await new Promise((res) => { canvas.toBlob(res, 'image/png'); });
  return { dataUrl: canvas.toDataURL('image/png'), blob };
}

export function dataUrlToBase64(dataUrl) {
  const idx = dataUrl.indexOf(',');
  return idx === -1 ? dataUrl : dataUrl.slice(idx + 1);
}

/** Share a PNG the best way this device can; resolves to 'shared' or 'downloaded'. */
export async function shareImage(blob, dataUrl, fileName, { text, dialogTitle } = {}) {
  const file = blob ? new File([blob], fileName, { type: 'image/png' }) : null;
  // 1) Web Share API with files — works in iOS WKWebView, no native plugin.
  if (file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    await navigator.share({ files: [file], title: 'LaChart' });
    return 'shared';
  }
  // 2) Native fallback via Capacitor (only if Filesystem is actually present).
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable?.('Filesystem')) {
    const written = await Filesystem.writeFile({
      path: fileName, data: dataUrlToBase64(dataUrl), directory: Directory.Cache, recursive: true,
    });
    await Share.share({ title: 'LaChart', text, files: [written.uri], dialogTitle });
    return 'shared';
  }
  // 3) Plain Web Share (no files) or <a download> on desktop web.
  if (file && typeof navigator.share === 'function') {
    await navigator.share({ files: [file], title: 'LaChart' });
    return 'shared';
  }
  const link = document.createElement('a');
  link.href = dataUrl; link.download = fileName;
  document.body.appendChild(link); link.click(); link.remove();
  return 'downloaded';
}
