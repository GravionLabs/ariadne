# Keyboard shortcuts

The **?** button at the end of the toolbox, or the `?` key, shows this list in the editor.

| Keys                         | Does                                                                                               |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `Ctrl+O`                     | Open a diagram                                                                                     |
| `Ctrl+S`                     | Save                                                                                               |
| `Ctrl+Shift+S`               | Save as                                                                                            |
| `Alt+1..8`                   | Show the tab with that number                                                                      |
| `Alt+9`                      | Show the last tab                                                                                  |
| `Alt+PageUp`, `Alt+PageDown` | Show the previous or next tab                                                                      |
| `Alt+W`                      | Close the tab (asks first when it has unsaved changes)                                             |
| `Alt+N`                      | New diagram, in a new tab                                                                          |
| `Ctrl+Z`                     | Undo                                                                                               |
| `Ctrl+Shift+Z`, `Ctrl+Y`     | Redo                                                                                               |
| `Tab`                        | Reach the diagram, then the "+" buttons, the inspector and the toolbar                             |
| Arrow keys (in the diagram)  | Move between states and transitions; the diagram scrolls to one that is covered or off screen      |
| `Ctrl`+arrow                 | Follow a transition                                                                                |
| `Home`, `End`                | First or last state                                                                                |
| `Ctrl+A`                     | Select everything                                                                                  |
| `Esc`                        | Clear the selection                                                                                |
| `Ctrl+F`                     | Find a state, transition or message by its text                                                    |
| `Enter` in the search field  | Select the next hit and bring it into view; with `Shift` the previous one. `Esc` closes the search |
| `F2`                         | Rename the selected state, or edit the event of the selected transition, in place                  |
| `N`                          | With a state selected: add a state after it (asks for the event and the name)                      |
| `F`                          | With a state selected: add a final state after it                                                  |
| `C`                          | With a state selected: connect it to an existing state (arrows pick the target, `Enter` joins)     |
| `E`                          | With a transition selected: edit its event                                                         |
| `Delete`                     | Remove the selection                                                                               |
| `+`, `-`, `0`                | Zoom in, out, reset                                                                                |
| `Enter` on a "+" button      | Open the add prompt                                                                                |
| `Enter` in the add prompt    | Add the state with the event and name typed; `Esc` adds it with the defaults                       |
| `?`                          | Show these shortcuts                                                                               |

`N`, `F`, `C` and `E` do nothing while you type in a field, while walking through the saga or viewing a path, or with a
modifier key held.

The search finds, regardless of case, states by name, transitions by event and guard, and activities (the commands and
events a state sends or publishes), requests, timers and routing slips by name; it shows the number of hits. The search
button in the toolbox opens it too. `Ctrl+F` in a text field or a dialog is left alone (the Source panel has its own
search).

On macOS, `Cmd` replaces `Ctrl` and `Option` replaces `Alt`. The `Alt` keys for tabs do nothing while you type in a field or
while a dialog is open, and not in VS Code. Typing in a field keeps its own undo history, so `Ctrl+Z` there does not undo the
diagram. Screen readers hear each state and transition and a live announcement of the selection;
`prefers-reduced-motion` turns the animated fit and centring off.
