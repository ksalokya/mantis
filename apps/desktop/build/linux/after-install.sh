#!/bin/bash
# electron-builder's stock after-install, plus an AppArmor profile.
#
# Ubuntu 24.04+ stops unprivileged apps from creating user namespaces, which Chromium's
# sandbox needs. The stock script tests namespaces as root (where they work), leaves
# chrome-sandbox without the SUID bit, and Mantis then aborts on launch. Chrome and
# VS Code solve this the same way: a profile that allows "userns" for this one binary.

if type update-alternatives 2>/dev/null >&1; then
    # Remove previous link if it doesn't use update-alternatives
    if [ -L '/usr/bin/${executable}' -a -e '/usr/bin/${executable}' -a "`readlink '/usr/bin/${executable}'`" != '/etc/alternatives/${executable}' ]; then
        rm -f '/usr/bin/${executable}'
    fi
    update-alternatives --install '/usr/bin/${executable}' '${executable}' '/opt/${sanitizedProductName}/${executable}' 100 || ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
else
    ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
fi

APPARMOR_PROFILE='/etc/apparmor.d/${executable}'
if [ -d /etc/apparmor.d ] && [ -f /etc/apparmor.d/abi/4.0 ] && hash apparmor_parser 2>/dev/null; then
    cat > "$APPARMOR_PROFILE" <<'PROFILE'
# Lets Mantis use Chromium's user-namespace sandbox (installed by the Mantis package).
abi <abi/4.0>,
include <tunables/global>

profile ${executable} /opt/${sanitizedProductName}/${executable} flags=(unconfined) {
  userns,

  include if exists <local/${executable}>
}
PROFILE
    apparmor_parser --replace --write-cache --skip-read-cache "$APPARMOR_PROFILE" || true
    chmod 0755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
elif ! { [[ -L /proc/self/ns/user ]] && unshare --user true; }; then
    # No AppArmor 4 and no user namespaces: fall back to the SUID sandbox helper.
    chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
else
    chmod 0755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
fi

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi

if hash gtk-update-icon-cache 2>/dev/null; then
    gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
