{ pkgs, ... }:
pkgs.stdenvNoCC.mkDerivation rec {
  pname = "homepage";
  version = (builtins.fromJSON (builtins.readFile ../package.json)).version;
  src = ../.;
  nativeBuildInputs = with pkgs; [
    nodejs_24
    pnpm_11
    pnpmConfigHook
  ];
  pnpmDeps = pkgs.fetchPnpmDeps {
    inherit src;
    inherit pname version;
    pnpm = pkgs.pnpm_11;
    fetcherVersion = 4;
    hash = "sha256-fIn48JO91zGz4wlSWWyJBKsquCD3tDYLwK0sm2DC91w=";
  };
  doCheck = true;
  checkPhase = ''
    runHook preCheck
    node_modules/.bin/prettier --check "src/**/*.{ts,js,astro,css,json,md}"
    node_modules/.bin/eslint "src/**/*.{ts,js,astro}"
    node_modules/.bin/astro check
    runHook postCheck
  '';
  buildPhase = ''
    pnpm build
  '';
  installPhase = ''
    cp -r dist $out
    find "$out" -type f ! -name '*.etag' -print0 | while IFS= read -r -d "" file; do
      # yoinked from byte-sized-emi https://git.byte-sized.fyi/emilia/nix-config/src/branch/main/nix/packages/linktree/default.nix
      # compute md5 hash and write only the hash to a .etag file next to the original file
      md5sum "$file" | awk '{print $1}' > "$file.etag"
    done
  '';
}
