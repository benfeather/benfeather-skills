/** What the GUI supervisor is asked to start, and where it answers. */
export interface GuiRequest {
  readonly cwd: string
  readonly blender: string
  readonly file?: string
  readonly port: number
  /** Open on the desktop's display, not a private Xvfb one. */
  readonly desktop?: boolean
  /** Gui_start.py's answer: the add-on listening, or why not. */
  readonly status: string
  /** The supervisor's answer once it holds a slot and Blender starts. */
  readonly marker: string
  readonly log: string
}
