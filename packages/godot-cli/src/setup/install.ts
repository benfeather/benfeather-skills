// The commands that install the binaries godot-cli runs: Homebrew on macOS, apt (pipx where apt has
// no package) and nix on Linux. Names checked against Homebrew, Debian's and Ubuntu's archives and
// nixpkgs, the nix ones as the repository's dev shell names them; see the README.

/** The commands that install one package, by the OS they run on; an OS that doesn't need it has none. */
type Install = Readonly<Partial<Record<NodeJS.Platform, readonly string[]>>>

/**
 * The Linux commands that install `apt`'s package `name`, or nixpkgs' `nix`.
 * @param apt - The apt command.
 * @param nix - The Nix command.
 * @returns The Linux commands that install `apt`'s package `name`, or nixpkgs' `nix`.
 */
const aptOrNix = (apt: string, nix: string): readonly string[] => [
  `sudo apt install ${apt}`,
  `nix profile add nixpkgs#${nix}`,
]

const gdtoolkit: Install = {
  darwin: ['brew install gdtoolkit'],
  // No Debian or Ubuntu package ships gdtoolkit
  linux: ['pipx install "gdtoolkit==4.*"', 'nix profile add nixpkgs#gdtoolkit_4'],
}

/** Each binary's install commands, by the name doctor looks it up by. */
const installs: Readonly<Record<string, Install>> = {
  godot: { darwin: ['brew install --cask godot'], linux: aptOrNix('godot', 'godot_4_7') },
  ffmpeg: { darwin: ['brew install ffmpeg'], linux: aptOrNix('ffmpeg', 'ffmpeg') },
  magick: { darwin: ['brew install imagemagick'], linux: aptOrNix('imagemagick', 'imagemagick') },
  gdformat: gdtoolkit,
  gdlint: gdtoolkit,
  // The X and Wayland servers a Linux engine run draws on; macOS draws on its own display
  Xvfb: { linux: aptOrNix('xvfb', 'xvfb') },
  sway: { linux: aptOrNix('sway', 'sway-unwrapped') },
}

/**
 * The commands that install `binary` on `platform`, each one enough alone.
 * @param binary - The binary's name, as doctor looks it up.
 * @param platform - The OS it is installed on.
 * @returns The commands; none for a binary godot-cli doesn't install, or doesn't use on `platform`.
 */
export const installCommands = (binary: string, platform: NodeJS.Platform): readonly string[] =>
  installs[binary]?.[platform] ?? []

/**
 * Commands as a message names them: each in backticks, the choices joined by "or".
 * @param commands - The commands, each one enough alone.
 * @returns The phrase.
 */
export const anyOf = (commands: readonly string[]): string =>
  commands.map((command) => `\`${command}\``).join(' or ')
