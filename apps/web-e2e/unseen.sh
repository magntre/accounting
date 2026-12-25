no_path_reaches_a_browser() {
  while IFS= read -r path; do
    case $path in
      apps/connection-test/* | apps/payroll-nz/* | libs/payroll-nz/*) ;;
      apps/* | libs/* | proto/*) return 1 ;;
      deploy/* | docs/* | *.md) ;;
      *) return 1 ;;
    esac
  done
}
