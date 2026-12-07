/** What the GUI supervisor is asked to start, and where it answers. */
export interface GuiRequest {
  readonly cwd: string
  readonly blender: string
  readonly file?: string
  readonly port: number
  /** Open on the platform's own display: off Linux, where there is no Xvfb. */
  readonly nativeDisplay?: boolean
  /** Gui_start.py's answer: the add-on listening, or why not. */
  readonly status: string
  /** The supervisor's answer once it holds a slot and Blender starts. */
  readonly marker: string
  readonly log: string
}
