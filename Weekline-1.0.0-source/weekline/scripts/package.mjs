import { execFileSync, spawnSync } from 'node:child_process'
import {
  accessSync,
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'

if (process.platform !== 'linux' || process.arch !== 'x64') {
  throw new Error('Build these packages with the Linux x64 Electron distribution on Linux x64.')
}
const root = resolve(import.meta.dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const { version, name, description, main, license = 'UNLICENSED' } = pkg
if (!/^\d+\.\d+\.\d+$/.test(version))
  throw new Error('Use a numeric release version with three components.')
const runtime = join(root, 'node_modules', 'electron', 'dist')
const dist = join(root, 'dist')
for (const asset of [
  'main.cjs',
  'preload.cjs',
  'worker.cjs',
  'app.css',
  'app.js',
  'index.html',
  'icon.png',
]) {
  accessSync(join(dist, asset))
}
const label = 'Weekline-' + version + '-linux-x64'
const deb = 'Weekline_' + version + '_amd64.deb'
const tarball = label + '.tar.gz'
const output = join(root, 'release')
mkdirSync(output, { recursive: true })

// The runtime keeps Electron's LICENSE and LICENSES.chromium.html. The font, UI
// and worker dependencies are bundled by esbuild, so retain their notices too.
function notices() {
  const parts = ['The Electron license is in LICENSE. Chromium notices are in LICENSES.chromium.html.']
  for (const module of [...Object.keys(pkg.dependencies), 'jsbi', 'scheduler'].sort()) {
    const folder = join(root, 'node_modules', module)
    const { version } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'))
    parts.push(module + ' ' + version, readFileSync(join(folder, 'LICENSE'), 'utf8'))
  }
  return parts.join('\n\n')
}

function assemble(folder) {
  cpSync(runtime, folder, { recursive: true, filter: (path) => basename(path) !== 'default_app.asar' })
  renameSync(join(folder, 'electron'), join(folder, 'weekline'))
  const app = join(folder, 'resources', 'app')
  mkdirSync(app, { recursive: true })
  cpSync(dist, join(app, 'dist'), { recursive: true })
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({
      name,
      version,
      private: true,
      productName: 'Weekline',
      desktopName: 'weekline.desktop',
      description,
      main,
      license,
    }),
  )
  writeFileSync(join(folder, 'THIRD-PARTY-NOTICES.txt'), notices())
  if (existsSync(join(root, 'LICENSE'))) copyFileSync(join(root, 'LICENSE'), join(app, 'LICENSE'))
}

// Source trees can be private to the build user. Set all installed modes explicitly.
function normalize(folder) {
  chmodSync(folder, 0o755)
  for (const item of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, item.name)
    if (item.isDirectory()) normalize(path)
    else if (item.isFile()) {
      const executable = ['weekline', 'chrome_crashpad_handler', 'chrome-sandbox'].includes(item.name)
      chmodSync(path, executable ? 0o755 : 0o644)
    } else throw new Error('Unexpected entry in package tree at ' + path)
  }
}

const desktop = `[Desktop Entry]
Version=1.0
Type=Application
Name=Weekline
Comment=Plan your week and track activity goals
Exec=/opt/weekline/weekline
TryExec=/opt/weekline/weekline
Icon=weekline
Terminal=false
StartupWMClass=weekline
Categories=Office;ProjectManagement;
Keywords=Calendar;Planner;Tasks;Widget;
Actions=Widget;

[Desktop Action Widget]
Name=Open widget
Exec=/opt/weekline/weekline --widget
`

const dependencies = [
  'libc6 (>= 2.25)',
  'libgcc-s1',
  'libatomic1',
  'libasound2t64 | libasound2',
  'libatk1.0-0t64 | libatk1.0-0',
  'libatk-bridge2.0-0t64 | libatk-bridge2.0-0',
  'libatspi2.0-0t64 | libatspi2.0-0',
  'libcairo2',
  'libcups2t64 | libcups2',
  'libdbus-1-3',
  'libexpat1',
  'libgbm1',
  'libglib2.0-0t64 | libglib2.0-0',
  'libgtk-3-0t64 | libgtk-3-0',
  'libnotify4',
  'libnspr4',
  'libnss3',
  'libpango-1.0-0',
  'libudev1',
  'libx11-6',
  'libxcb1',
  'libxcomposite1',
  'libxdamage1',
  'libxext6',
  'libxfixes3',
  'libxkbcommon0',
  'libxrandr2',
]

function debianLayout(base, portable) {
  for (const path of [
    'opt',
    'usr/bin',
    'usr/share/applications',
    'usr/share/doc/weekline',
    'usr/share/icons/hicolor/512x512/apps',
    'usr/share/icons/hicolor/scalable/apps',
  ]) {
    mkdirSync(join(base, path), { recursive: true })
  }
  const installed = join(base, 'opt/weekline')
  renameSync(portable, installed)
  writeFileSync(join(base, 'usr/share/applications/weekline.desktop'), desktop)
  copyFileSync(
    join(installed, 'resources/app/dist/icon.png'),
    join(base, 'usr/share/icons/hicolor/512x512/apps/weekline.png'),
  )
  copyFileSync(
    join(root, 'assets/icon.svg'),
    join(base, 'usr/share/icons/hicolor/scalable/apps/weekline.svg'),
  )
  const terms = join(installed, 'resources/app/LICENSE')
  writeFileSync(
    join(base, 'usr/share/doc/weekline/copyright'),
    (existsSync(terms) ? readFileSync(terms, 'utf8') : 'Weekline is marked ' + license + '.') +
      '\n\nSee /opt/weekline/LICENSE, LICENSES.chromium.html and THIRD-PARTY-NOTICES.txt for bundled software licenses.\n',
  )
  const size = execFileSync('du', ['-sk', base], { encoding: 'utf8' }).split(/\s/)[0]
  mkdirSync(join(base, 'DEBIAN'))
  writeFileSync(
    join(base, 'DEBIAN/control'),
    `Package: weekline
Version: ${version}
Section: utils
Priority: optional
Architecture: amd64
Maintainer: Weekline contributors <weekline@localhost>
Installed-Size: ${size}
Depends: ${dependencies.join(', ')}
Suggests: xwayland
Description: ${description}
 Organize missions, schedule sessions and track progress offline.
`,
  )
  normalize(base)
  symlinkSync('../../opt/weekline/weekline', join(base, 'usr/bin/weekline'))
  // Only dpkg installs this helper with root ownership. Never elevate it in the tarball.
  chmodSync(join(installed, 'chrome-sandbox'), 0o4755)
}

const stage = mkdtempSync(join(output, '.stage-'))
try {
  const portable = join(stage, label)
  assemble(portable)
  normalize(portable)
  const gzip = spawnSync('pigz', ['--version']).status === 0 ? '--use-compress-program=pigz -p 2' : '-z'
  execFileSync(
    'tar',
    [
      '--sort=name',
      '--owner=0',
      '--group=0',
      '--numeric-owner',
      gzip,
      '-cf',
      join(stage, tarball),
      '-C',
      stage,
      label,
    ],
    { stdio: 'inherit' },
  )
  const base = join(stage, 'debian')
  debianLayout(base, portable)
  execFileSync('dpkg-deb', ['--build', '--root-owner-group', '-Zxz', '-z1', base, join(stage, deb)], {
    stdio: 'inherit',
  })
  for (const file of [deb, tarball]) {
    const destination = join(output, file)
    chmodSync(join(stage, file), 0o644)
    renameSync(join(stage, file), destination)
    console.log(destination, '(' + (statSync(destination).size / 1048576).toFixed(1) + ' MiB)')
  }
} finally {
  // Never remove a prior package or an unrelated file in release/.
  rmSync(stage, { recursive: true, force: true })
}
