use crate::mise_fake::{script, sum};
use mosaic_executor::mise::VERSION;
use std::path::Path;

/// A mise that installs any tool as a script that notes its arguments in `went`,
/// and notes its own in `tools/asked`.
pub fn fake_mise(home: &Path) {
    let program = home.join(format!(".local/share/mosaic/mise/{VERSION}/bin/mise"));
    let text = r#"#!/bin/sh
echo "$*" >> "$MISE_DATA_DIR/asked"
[ -f mise.toml ] && set -- "$@" $(sed -n 's/^"\(.*\)" = "\(.*\)"$/\1 \2/p' mise.toml)
case "$1" in
latest)
  case "$2" in go) echo 1.27.5 ;; node@lts | node@22) echo 22.1.0 ;; *) echo unknown; exit 1 ;; esac ;;
lock)
  printf '[[tools.%s]]\nversion = "%s"\n[tools.%s."platforms.linux-x64"]\n' "$4" "$5" "$4" > mise.lock
  printf '%s\nurl = "https://example.invalid/a"\n' 'SUM' >> mise.lock ;;
install | bin-paths)
  d="$MISE_DATA_DIR/installs/$3/$4/bin"
  [ "$1" = bin-paths ] && d="$MISE_DATA_DIR/installs/$2/$3/bin"
  if [ "$1" = install ]; then
    mkdir -p "$d"
    for p in "$3" $([ "$3" = node ] && echo npm); do
      printf '#!/bin/sh\necho "$@" >> went\n[ ! -e fail ]\n' > "$d/$p"
      chmod 755 "$d/$p"
    done
  else
    echo "$d"
  fi ;;
esac
"#;
    script(&program, &text.replace("SUM", &sum()));
}
