import type { Plugin } from 'vite';

/** Lists what a singalong needs to open without a connection: the first chunk, its styles and the Latin fonts. */
export function offlineFiles(): Plugin {
  return {
    name: 'offline-files',
    generateBundle(_, bundle) {
      const files = new Set<string>();
      const add = (name: string) => {
        const chunk = bundle[name];
        if (files.has(name) || chunk?.type !== 'chunk') return;
        files.add(name);
        chunk.imports.forEach(add);
        chunk.viteMetadata?.importedCss.forEach((css) => files.add(css));
      };
      for (const out of Object.values(bundle)) {
        if (out.type === 'chunk' && out.isEntry) add(out.fileName);
        if (/archivo-latin-.*\.woff2$/.test(out.fileName)) files.add(out.fileName);
      }
      const size = (name: string) => {
        const out = bundle[name];
        return Buffer.byteLength(out.type === 'chunk' ? out.code : out.source);
      };
      const list = { files: [...files].map((f) => `/${f}`), bytes: [...files].reduce((n, f) => n + size(f), 0) };
      this.emitFile({ type: 'asset', fileName: 'offline.json', source: JSON.stringify(list) });
    },
  };
}
