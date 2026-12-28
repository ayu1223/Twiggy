import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const origin = process.env.API_ORIGIN?.trim().replace(/\/$/, '');
if (!origin || !origin.startsWith('https://') || new URL(origin).origin !== origin) {
  throw new Error('Set API_ORIGIN to the public HTTPS backend origin without /api.');
}
const html = readFileSync('frontend/index.html', 'utf8');
mkdirSync('dist', { recursive: true });
for (const file of ['app.js', 'voice.js', 'styles.css'])
  copyFileSync(`frontend/${file}`, `dist/${file}`);
writeFileSync(
  'dist/index.html',
  html.replace('name="api-origin" content=""', `name="api-origin" content="${origin}"`),
);
