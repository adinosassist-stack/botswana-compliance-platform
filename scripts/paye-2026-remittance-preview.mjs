import { pathToFileURL } from 'node:url';
import { previewPayeRemittance } from '../cloudflare/src/regulatory-paye-remittance-preview.js';

export { previewPayeRemittance };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = JSON.parse(process.argv[2] ?? '{}');
  console.log(JSON.stringify(previewPayeRemittance(input)));
}
