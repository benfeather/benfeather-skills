// The commands that install the binaries blender-dev needs: Homebrew on macOS, apt and nix on Linux.
// Names checked against Homebrew's cask, Debian's and Ubuntu's archives and nixpkgs; see the README.

/**
 * The commands that install Blender on `platform`: Homebrew's cask on macOS, else apt's and
 * nixpkgs' package.
 * @param platform - The OS Blender is installed on.
 * @returns The commands, each one enough alone.
 */
export const blenderInstall = (platform: NodeJS.Platform): readonly string[] =>
  platform === 'darwin'
    ? ['brew install --cask blender']
    : ['sudo apt install blender', 'nix profile add nixpkgs#blender']

/** The commands that install Xvfb on Linux, the one OS whose GUI Blender opens on it. */
export const xvfbInstall: readonly string[] = [
  'sudo apt install xvfb',
  'nix profile add nixpkgs#xvfb',
]

/**
 * Commands as a message names them: each in backticks, the choices joined by "or".
 * @param commands - The commands, each one enough alone.
 * @returns The phrase.
 */
export const anyOf = (commands: readonly string[]): string =>
  commands.map((command) => `\`${command}\``).join(' or ')
