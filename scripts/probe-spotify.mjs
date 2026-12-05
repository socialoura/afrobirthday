// Run from the repository: node scripts/probe-spotify.mjs
// Only consumes one converter request and downloads to memory. No order or upload.
// Load the production function with the locked compiler, including on Node builds
// without native TypeScript support. Do not import order, DB or storage modules.
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/spotifyAudio.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}});
const { downloadSpotifyAudio } = await import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));
if (!process.env.RAPIDAPI_KEY) {
  console.error('RAPIDAPI_KEY is required in the environment');
  process.exitCode = 1;
} else {
  try {
    const { bytes, durationMs } = await downloadSpotifyAudio(process.argv[2] ?? 'https://open.spotify.com/track/4Fb44L52QsQtHT0mL9WhtE');
    console.log(JSON.stringify({bytes:bytes.length, durationMs}));
  } catch {
    console.error('Spotify audio unavailable');
    process.exitCode = 1;
  }
}
