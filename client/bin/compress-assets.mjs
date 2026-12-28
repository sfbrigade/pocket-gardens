import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

for (const file of globSync('dist/client/assets/**/*.{js,mjs,css}')) {
  const source = readFileSync(file);
  const br = brotliCompressSync(source, { params: { [constants.BROTLI_PARAM_QUALITY]: 7 } });
  const gzip = gzipSync(source);
  if (br.length < source.length) writeFileSync(`${file}.br`, br);
  if (gzip.length < source.length) writeFileSync(`${file}.gz`, gzip);
}
