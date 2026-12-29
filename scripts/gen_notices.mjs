// Writes the licence texts of everything that ships inside the program:
//   THIRD_PARTY_NOTICES.md                                      (repository root)
//   go/internal/desktop/frontend/src/assets/third-party-notices.txt   (shown in the About page)
// Run after changing go.mod or the frontend dependencies:
//   cd go/internal/desktop/frontend && npm ci && cd ../../../.. && node scripts/gen_notices.mjs
// It reads the licence files of the Go modules linked into the program (all three systems) from the
// module cache and of the frontend packages from node_modules.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const front = join(root, 'go', 'internal', 'desktop', 'frontend');

function licenseOf(dir) {
  const name = readdirSync(dir).find((f) => /^(licen[sc]e|copying|unlicense)(\.|$)/i.test(f));
  return name ? readFileSync(join(dir, name), 'utf8').trim() : '';
}

const modules = new Map();
const nested = new Map();
for (const goos of ['linux', 'windows', 'darwin']) {
  const out = execFileSync(
    'go',
    ['list', '-tags', 'desktop,production,webkit2_41', '-deps', '-f', '{{$d := .Dir}}{{with .Module}}{{if not .Main}}{{.Path}}|{{.Version}}|{{.Dir}}|{{$d}}{{end}}{{end}}', './cmd/foresprint'],
    { cwd: join(root, 'go'), env: { ...process.env, GOOS: goos, CGO_ENABLED: '1' }, encoding: 'utf8' },
  );
  for (const line of out.split('\n').filter(Boolean)) {
    const [path, version, dir, pkgDir] = line.split('|');
    modules.set(path, { version, dir });
    // A module can vendor code under its own licence in a sub-directory (for example an internal copy
    // of another library); that notice has to ship too.
    if (pkgDir !== dir && existsSync(pkgDir) && licenseOf(pkgDir)) nested.set(pkgDir, { path, version, dir, pkgDir });
  }
}

const parts = [
  `# Third-party notices\n\nForesprint itself is licensed under the EUPL-1.2 (see LICENSE). The program contains the following\nthird-party components, which are licensed as stated below.\n`,
];
const section = (title, text) => parts.push(`\n---\n\n## ${title}\n\n${text}\n`);

section('Iosevka and Iosevka Aile (fonts)', readFileSync(join(front, 'src/assets/fonts/LICENSE-Iosevka.md'), 'utf8').trim());
section('Material Symbols (icons), @material-symbols/svg-400', licenseOf(join(front, 'node_modules/@material-symbols/svg-400')));
// The packages the frontend build bundles: Svelte and the runtime dependencies it brings along.
// clsx is optional: Svelte 5.63 no longer depends on it (it ships its own implementation).
for (const name of ['svelte', 'clsx', 'esm-env']) {
  const dir = join(front, 'node_modules', name);
  if (name === 'clsx' && !existsSync(dir)) continue;
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  section(`${name} ${pkg.version} (user interface runtime)`, licenseOf(dir));
}
section('Holiday data (Python "holidays" library, embedded in the program)', readFileSync(join(root, 'go/internal/holidays/LICENSE-python-holidays.txt'), 'utf8').trim());
const goroot = execFileSync('go', ['env', 'GOROOT'], { encoding: 'utf8' }).trim();
section('Go standard library and runtime', readFileSync(join(goroot, 'LICENSE'), 'utf8').trim());

for (const [path, { version, dir }] of [...modules].sort(([a], [b]) => a.localeCompare(b))) {
  const text = existsSync(dir) ? licenseOf(dir) : '';
  if (!text) throw new Error(`no licence file for ${path} ${version}`);
  section(`${path} ${version}`, text);
}

for (const { path, version, dir, pkgDir } of [...nested.values()].sort((a, b) => a.pkgDir.localeCompare(b.pkgDir))) {
  const text = licenseOf(pkgDir);
  if (text === licenseOf(dir)) continue;
  section(`${path} ${version}, ${pkgDir.slice(dir.length + 1)}`, text);
}

const text = parts.join('');
writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), text);
writeFileSync(join(front, 'src/assets/third-party-notices.txt'), text);
console.log(`${modules.size} Go modules, ${(text.length / 1024).toFixed(0)} KiB`);
