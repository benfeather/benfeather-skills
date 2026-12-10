{
  description = "benfeather-skills: the dev shell holding every program the gate and the engine tests run";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];
      forEachSystem = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forEachSystem (
        pkgs:
        let
          inherit (pkgs) lib stdenv;
          # Bun runs the workspace (scripts/dev-shell-check.sh holds it to package.json's
          # packageManager); uv, ruff and basedpyright check blender-cli's Python, and gdtoolkit
          # godot-cli's GDScript. The rest are what the tests run, so none skips for want of a
          # program: ffmpeg and ImageMagick encode and draw, fontconfig finds a sheet's font, git-lfs
          # fills a worktree, Python unzips the editor add-on, and Node runs the MCP server
          everywhere = with pkgs; [
            basedpyright
            bun
            ffmpeg
            fontconfig
            gdtoolkit_4
            git
            git-lfs
            imagemagick
            nodejs
            python3
            ruff
            uv
          ];
          # unshare and ip give each engine test a network of its own, Xvfb a display to record and
          # sway a Wayland one, and Godot runs the engine tests
          linuxOnly = with pkgs; [
            godot_4_7
            iproute2
            sway-unwrapped
            util-linux
            xvfb
          ];
        in
        {
          default = pkgs.mkShellNoCC (
            {
              # Each program's bin output alone, so entering the shell skips their headers
              packages = map lib.getBin (everywhere ++ lib.optionals stdenv.hostPlatform.isLinux linuxOnly);
              # A sheet's caption font, the same on every machine
              CONTACT_SHEET_FONT = "${pkgs.dejavu_fonts}/share/fonts/truetype/DejaVuSansMono.ttf";
            }
            // lib.optionalAttrs stdenv.hostPlatform.isLinux {
              # Software runs draw with lavapipe (Mesa's Vulkan on the CPU), which a machine with
              # no /run/opengl-driver (CI's runner) lacks
              GODOT_CLI_VULKAN_SOFTWARE = "${pkgs.mesa}/share/vulkan/icd.d/lvp_icd.${stdenv.hostPlatform.parsed.cpu.name}.json";
            }
          );
        }
      );
    };
}
