// Ad-hoc signs the macOS app ("codesign --sign -"). It is free and needs no Apple account.
// Apple silicon refuses to run unsigned code, and an ad-hoc signed download gets the
// "Open Anyway" prompt instead of "Mantis is damaged". It does not replace notarization.
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

const UNIVERSAL = 4; // builder-util Arch.universal

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  // A universal build packs x64 and arm64 first, then merges them; sign only the merged app.
  if (context.arch !== UNIVERSAL) return;
  const app = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
