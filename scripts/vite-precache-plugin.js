// Vite plugin: after the build, list the emitted app shell files and write them
// (plus a content-derived version) into dist/sw.js, replacing the placeholders.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function precachePlugin() {
  let outDir = 'dist';
  return {
    name: 'lnl-precache',
    apply: 'build',
    configResolved(cfg) { outDir = path.resolve(cfg.root, cfg.build.outDir); },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
        const p = path.join(dir, d.name);
        return d.isDirectory() ? walk(p) : [p];
      });
      const assetsDir = path.join(outDir, 'assets');
      // Skip the lazy, host-only AI-from-file chunks (pdf.js, jszip): ~2 MB students never need offline.
      const files = (fs.existsSync(assetsDir) ? walk(assetsDir) : []).filter((f) => !/[\\/](pdf|jszip)[.\w-]*\.m?js$/.test(f));
      const urls = ['/', ...files.map((f) => '/' + path.relative(outDir, f).split(path.sep).join('/'))];
      const version = crypto.createHash('sha1').update(urls.join('|')).update(fs.readFileSync(path.join(outDir, 'index.html'))).digest('hex').slice(0, 10);
      const src = fs.readFileSync(swPath, 'utf8')
        .replace('__SW_VERSION__', version)
        .replace('__PRECACHE_LIST__', JSON.stringify(urls).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      fs.writeFileSync(swPath, src);
    },
  };
}
