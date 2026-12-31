# Core B3: AI off, offline, and what MOSAIC keeps

2026-12-31. Track B, phase B3 (docs/09: "AI-off and offline modes verified"). Status: approved by the user, 2026-12-31.

## Intent
MOSAIC promises to be useful with AI off or offline, and local-first (docs/01). Today neither can be chosen: if the local model runs, `ask` and `setup` use it, and `setup --run` offers downloads. What MOSAIC keeps is spread over several folders, and only the search index can be erased. The person should be able to choose, see and erase, in one place.

## Goals
- One saved switch for AI and one for offline, with every command behaving as the switches say.
- One command that shows what the model may be given and what is kept, where and how large.
- Erasing what is kept, after a clear prompt.
- Proof for every command, not a claim.

## Non-goals
- The system cutting off MOSAIC's network (not chosen by the user). Offline is MOSAIC declining, not a wall.
- Encrypting stored data, automatic deletion by age, a per-run flag, a graphical screen.
- Controlling other programs: Ollama has its own network behaviour.
- Running a network step without network in the hope that its cache is enough.

Failure even if it works: a switch says off and something is still sent or asked; or an erase takes more than the prompt said.

## Approaches
- A. Switches only. Smallest; leaves "privacy controls" undone.
- **B. Switches, plus showing and erasing (chosen by the user, 2026-12-31).** What docs/09 asks for.
- C. B, and the system blocks the network too. A stronger promise; more work, and more that can break on WSL.

## Commands
    mosaic privacy                      show everything below; changes nothing
    mosaic privacy ai on|off
    mosaic privacy offline on|off
    mosaic privacy erase index|history|snapshots|caches|tools|all

`mosaic privacy` prints, for example:

    AI: on (a local model, only on this computer)
    Offline: off (setup --run can download, after your yes)
    What the model can be given
      ask    files in the folder you name, and matching text from indexed folders
      setup  project files, and the end of a failed step's output with known secrets hidden
      Files such as .env and private keys are not opened for it. A secret inside another file can reach it.
    Kept on this computer, not encrypted
      history     12 actions, 9 can be undone    84 KB    ~/.local/share/mosaic/ledger.db
      snapshots   3                              (in the same file)
      index       2 folders, 310 files           8.1 MB   ~/.local/share/mosaic/index.db
      caches      setup downloads, logins        1.2 GB   ~/.cache/mosaic
      tools       node 26.1.0, python 3.14.2     702 MB   ~/.local/share/mosaic/tools
    Erase with: mosaic privacy erase <name>

It opens no project file, does not refresh the index and does not contact the model. A part that cannot be read says so; it is never shown as empty.

## The switches
Saved in `settings.toml` beside the grants file in use (so `--grants` moves it):

    ai = false
    offline = true

- No file means AI on and offline off, as today. A key left out has that same value.
- A file that cannot be read, or holds an unknown key, stops `ask`, `setup` and the switches with an error. It is never taken for the default, as that would turn AI back on. Other commands go on, with offline taken as on.
- It joins the files no action may touch, like the grants file.
- It is read once when a command starts. A switch does not stop a command that is already running.
- Turning either switch is reversible, so it needs no prompt; the command prints how to reverse it.

**AI off.** No connection to the model server is made, not even to see whether it runs.

| Command | With AI off |
|---|---|
| `ask` | Refuses before it reads any file: `AI is off. Turn it on with: mosaic privacy ai on. To find words in indexed folders: mosaic search` |
| `setup` | The plan as without a model, with: `AI is off: README, Dockerfile and code were not checked` |
| failed step | Known causes as today; otherwise `No known cause was found, and AI is off.` |
| all others | No change; they never use a model |

**Offline on.**

| Command | With offline on |
|---|---|
| `setup` | The plan marks what needs network: `needs network, blocked: offline is on` |
| `setup --run` | If a step or an install needs network it stops before the first prompt, names them, and runs nothing. A project that needs none runs as usual |
| `undo` | Works, an installed tool included: removing it needs no network |
| `ask` | Works: the model is on this computer |
| all others | No change |

The rule is enforced in the broker: when offline, `Broker::plan` refuses every call of class External (network steps, installs, fetching mise). Version look-ups happen only after such a plan was accepted, so they stop too. `setup` checks first only to give a better message. Grants are not changed, as undoing an install checks them.

**What offline does not cover,** said by `mosaic privacy` and the README: on WSL or in a virtual machine a step marked "no network" can still reach services on the host; Ollama is another program; and `setup` asks installed tools for their version outside the sandbox, where a version manager's stand-in could go online by itself. The known ones are told not to.

## Erasing
Each asks once on the terminal and needs the exact word `yes`; without a terminal it refuses. The prompt names what goes, how much, and what stops working, and says it cannot be undone. The model has no tool for any of this.

| Name | Erases | The prompt also says |
|---|---|---|
| `index` | Indexed text and the folder list, as `mosaic index delete` does | Your files and exclusions stay |
| `history` | Every recorded action | How many can still be undone now, and never again after |
| `snapshots` | Every saved snapshot | They can no longer be restored; your projects are not touched |
| `caches` | `~/.cache/mosaic` | The next setup downloads again; logins that steps saved there go |
| `tools` | Tools MOSAIC installed, and mise | Projects that use them, such as a Python `.venv`, stop working until setup runs again |
| `all` | All five | All of the above |

- The switches, the grants file and your index exclusions are always kept: they protect you. Your own files are never touched.
- It holds the ledger's lock, which `apply`, `undo` and `setup --run` hold too, and mise's, so it refuses while one of them runs. A run started with another `--ledger` is not noticed; the prompt for `caches` and `tools` says to stop those first. Where there is no ledger, none is made.
- History and snapshots share one file. Erasing one leaves the other. The file is then written anew, and its side file emptied, so erased text does not stay in it. Numbers are not reused, so an old `AH-0001` never means something else.
- Erased `tools` whose installs are still in the history are marked undone there, so a later `undo` says `already undone` in place of claiming it removed something.
- No link is followed out of these folders.
- `all` goes on after a part fails, then lists what was erased and what was not, and ends with exit code 1.
- Backups and old disk blocks are out of reach. The prompt does not claim otherwise.

**Fix found on the way:** the history file is made with the system's default mode, so other users of the computer may be able to read it. It becomes 0600, as the index is; an existing one is changed when opened.

## Verification
"Verified" means these pass:
1. A table of every command, run with AI off against a fake model server that counts connections: the count is 0 for each. A new command that is not in the table fails the test.
2. The same table with offline on, with fake `mise` and network steps that note being started: none is.
3. A broken settings file never leads to a model call or a download.
4. By hand, the real program in a private network whose only way out is a dummy interface that counts packets: with offline on, no command sends one. A control run with offline off must send some, or the check proves nothing. Nothing is downloaded.
5. By hand, the real model with no network: `ask` and `setup` work with offline on.
6. After each erase, a marker word stored beforehand is in none of MOSAIC's files, and the parts not named are unchanged.

## Left to the builder
Exact wording where it is not quoted, how sizes are rounded, and where the switch-reading code lives.

## Calls I made, please check
- `setup --run` with offline on stops completely when any step needs network, in place of running the ones before it. A half-made setup is worse.
- Turning AI on again needs no prompt.
- Erasing the history leaves no trace that it was erased.
- `history` is erased even if some actions could still be undone; the prompt says how many.
