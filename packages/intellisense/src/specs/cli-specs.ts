import { DeclarativeCliSpecSchema, type DeclarativeCliSpec } from '../engine/security.js';
import { EXTENDED_RAW_CLI_SPECS } from './cli-specs-extended.js';

const RAW_CLI_SPECS: DeclarativeCliSpec[] = [
  {
    command: 'git',
    description: 'Distributed version control system',
    documentation: 'Usage: git <command> [<args>]\nInspect, stage, branch, commit, and sync repositories.',
    flags: [
      { names: ['--version', '-v'], description: 'Show installed Git version' },
      { names: ['--help', '-h'], description: 'Show Git usage help' },
      { names: ['-C'], description: 'Run as if git was started in <path>', takesValue: true, valueHint: 'path' },
      { names: ['--no-pager'], description: 'Do not pipe git output into a pager' },
    ],
    subcommands: [
      {
        name: 'status',
        description: 'Show working tree status',
        documentation: 'Displays modified, staged, and untracked files relative to HEAD.',
        flags: [
          { names: ['--short', '-s'], description: 'Give output in compact short format' },
          { names: ['--branch', '-b'], description: 'Show branch and tracking info' },
          { names: ['--porcelain'], description: 'Machine-readable output' },
          { names: ['--ignored'], description: 'Show ignored files' },
        ],
      },
      {
        name: 'checkout',
        description: 'Switch branches or restore working tree files',
        documentation: 'Usage: git checkout [-b <new-branch>] <branch|ref>',
        argGenerator: 'git-refs',
        flags: [
          { names: ['-b'], description: 'Create and checkout a new branch', takesValue: true, valueHint: 'branch' },
          { names: ['-B'], description: 'Create or reset and checkout a branch', takesValue: true, valueHint: 'branch' },
          { names: ['--track', '-t'], description: 'Set up upstream tracking configuration' },
          { names: ['--force', '-f'], description: 'Discard local modifications when switching' },
        ],
      },
      {
        name: 'switch',
        description: 'Switch branches safely',
        documentation: 'Usage: git switch [-c <new-branch>] <branch>',
        argGenerator: 'git-branches',
        flags: [
          { names: ['-c', '--create'], description: 'Create and switch to a new branch', takesValue: true, valueHint: 'branch' },
          { names: ['-C', '--force-create'], description: 'Create or reset and switch to a branch', takesValue: true },
          { names: ['--detach', '-d'], description: 'Switch to a commit for inspection' },
        ],
      },
      {
        name: 'branch',
        description: 'List, create, or delete branches',
        argGenerator: 'git-branches',
        flags: [
          { names: ['--all', '-a'], description: 'List both local and remote-tracking branches' },
          { names: ['--remotes', '-r'], description: 'List remote-tracking branches' },
          { names: ['-d', '--delete'], description: 'Delete a merged branch' },
          { names: ['-D'], description: 'Force-delete a branch' },
          { names: ['-m', '--move'], description: 'Rename a branch' },
          { names: ['-vv'], description: 'Show upstream tracking and last commit subject' },
        ],
      },
      {
        name: 'add',
        description: 'Add file contents to the staging index',
        argGenerator: 'paths',
        flags: [
          { names: ['--all', '-A'], description: 'Stage all changes across the repository' },
          { names: ['--patch', '-p'], description: 'Interactively choose hunks to stage' },
          { names: ['--update', '-u'], description: 'Update tracked files only' },
          { names: ['--dry-run', '-n'], description: 'Show what would be staged without staging' },
        ],
      },
      {
        name: 'commit',
        description: 'Record staged changes to the repository',
        flags: [
          { names: ['-m', '--message'], description: 'Use the given message as the commit message', takesValue: true, valueHint: 'msg' },
          { names: ['--amend'], description: 'Amend the previous commit' },
          { names: ['--no-edit'], description: 'Keep existing commit message when amending' },
          { names: ['-a', '--all'], description: 'Stage modified/deleted tracked files automatically' },
          { names: ['-S', '--gpg-sign'], description: 'GPG/SSH-sign the commit' },
        ],
      },
      {
        name: 'push',
        description: 'Update remote refs along with associated objects',
        argGenerator: 'git-remotes',
        flags: [
          { names: ['-u', '--set-upstream'], description: 'Set upstream tracking for the current branch' },
          { names: ['--force-with-lease'], description: 'Safer force push verifying remote ref' },
          { names: ['--tags'], description: 'Push all tags under refs/tags' },
          { names: ['--dry-run', '-n'], description: 'Simulate push without sending updates' },
        ],
      },
      {
        name: 'pull',
        description: 'Fetch from and integrate with another repository or branch',
        argGenerator: 'git-remotes',
        flags: [
          { names: ['--rebase', '-r'], description: 'Rebase current branch on top of upstream' },
          { names: ['--ff-only'], description: 'Only update if fast-forward is possible' },
          { names: ['--prune', '-p'], description: 'Remove stale remote-tracking references' },
        ],
      },
      {
        name: 'fetch',
        description: 'Download objects and refs from another repository',
        argGenerator: 'git-remotes',
        flags: [
          { names: ['--all'], description: 'Fetch all remotes' },
          { names: ['--prune', '-p'], description: 'Prune deleted remote-tracking branches' },
          { names: ['--tags'], description: 'Fetch all tags from remote' },
        ],
      },
      {
        name: 'log',
        description: 'Show commit logs',
        argGenerator: 'git-refs',
        flags: [
          { names: ['--oneline'], description: 'Condense each commit to a single line' },
          { names: ['--graph'], description: 'Draw ASCII commit graph' },
          { names: ['--decorate'], description: 'Show branch and tag names' },
          { names: ['--stat'], description: 'Show file diffstat per commit' },
          { names: ['-n'], description: 'Limit number of commits to show', takesValue: true, valueHint: 'count' },
        ],
      },
      {
        name: 'diff',
        description: 'Show changes between commits, working tree, and index',
        argGenerator: 'git-refs',
        flags: [
          { names: ['--staged', '--cached'], description: 'Show staged changes relative to HEAD' },
          { names: ['--stat'], description: 'Generate a diffstat summary' },
          { names: ['--name-only'], description: 'Show only names of changed files' },
        ],
      },
      {
        name: 'merge',
        description: 'Join two or more development histories together',
        argGenerator: 'git-branches',
        flags: [
          { names: ['--no-ff'], description: 'Always create a merge commit' },
          { names: ['--squash'], description: 'Squash commits into staging area' },
          { names: ['--abort'], description: 'Abort an in-progress conflicted merge' },
        ],
      },
      {
        name: 'rebase',
        description: 'Reapply commits on top of another base tip',
        argGenerator: 'git-branches',
        flags: [
          { names: ['-i', '--interactive'], description: 'Interactively edit commit sequence' },
          { names: ['--continue'], description: 'Continue after resolving conflicts' },
          { names: ['--abort'], description: 'Abort rebase and restore original branch' },
        ],
      },
      {
        name: 'stash',
        description: 'Stash local changes in a dirty working directory',
        subcommands: [
          { name: 'push', description: 'Save local modifications to a new stash entry' },
          { name: 'pop', description: 'Apply and remove the latest stash entry' },
          { name: 'apply', description: 'Apply a stash entry without removing it' },
          { name: 'list', description: 'List all saved stash entries' },
          { name: 'drop', description: 'Remove a single stash entry' },
          { name: 'show', description: 'Inspect changes recorded in a stash' },
        ],
      },
      {
        name: 'reset',
        description: 'Reset current HEAD to the specified state',
        argGenerator: 'git-refs',
        flags: [
          { names: ['--soft'], description: 'Move HEAD only; keep index and working tree' },
          { names: ['--mixed'], description: 'Reset HEAD and index; keep working tree' },
          { names: ['--hard'], description: 'Reset HEAD, index, and working tree (destructive)' },
        ],
      },
      {
        name: 'cherry-pick',
        description: 'Apply changes introduced by existing commits',
        argGenerator: 'git-refs',
        flags: [
          { names: ['--no-commit', '-n'], description: 'Apply changes without creating a commit' },
          { names: ['--abort'], description: 'Cancel an in-progress cherry-pick' },
        ],
      },
      {
        name: 'tag',
        description: 'Create, list, delete or verify a tag object',
        argGenerator: 'git-tags',
        flags: [
          { names: ['-a', '--annotate'], description: 'Create an annotated tag' },
          { names: ['-l', '--list'], description: 'List existing tags' },
          { names: ['-d', '--delete'], description: 'Delete a tag' },
        ],
      },
      {
        name: 'remote',
        description: 'Manage tracked remote repositories',
        subcommands: [
          { name: 'add', description: 'Add a new remote' },
          { name: 'remove', description: 'Remove an existing remote', argGenerator: 'git-remotes' },
          { name: 'rename', description: 'Rename an existing remote', argGenerator: 'git-remotes' },
          { name: 'get-url', description: 'Print URLs for a remote', argGenerator: 'git-remotes' },
          { name: 'set-url', description: 'Change URL for a remote', argGenerator: 'git-remotes' },
          { name: 'prune', description: 'Prune stale tracking branches', argGenerator: 'git-remotes' },
        ],
        flags: [{ names: ['-v', '--verbose'], description: 'Show remote URLs' }],
      },
      {
        name: 'worktree',
        description: 'Manage multiple working trees',
        subcommands: [
          { name: 'list', description: 'List active worktrees' },
          { name: 'add', description: 'Create a new worktree' },
          { name: 'remove', description: 'Remove a worktree' },
          { name: 'prune', description: 'Prune stale worktree info' },
        ],
      },
      { name: 'clone', description: 'Clone a repository into a new directory' },
      { name: 'init', description: 'Create an empty Git repository' },
      { name: 'restore', description: 'Restore working tree files', argGenerator: 'paths' },
    ],
  },
  {
    command: 'pnpm',
    description: 'Fast, disk space efficient package manager',
    documentation: 'Usage: pnpm <command> [args]\nSupports workspace filters and project package.json scripts.',
    argGenerator: 'project-scripts',
    flags: [
      { names: ['--filter', '-F'], description: 'Scope command to matching workspace package(s)', takesValue: true, valueHint: 'pkg' },
      { names: ['-r', '--recursive'], description: 'Run command across every workspace package' },
      { names: ['-w', '--workspace-root'], description: 'Run command in the workspace root' },
      { names: ['--version', '-v'], description: 'Show pnpm version' },
    ],
    subcommands: [
      {
        name: 'install',
        aliases: ['i'],
        description: 'Install all dependencies for the project',
        flags: [
          { names: ['--frozen-lockfile'], description: 'Fail if lockfile would be updated' },
          { names: ['--prod'], description: 'Install production dependencies only' },
          { names: ['--offline'], description: 'Use local pnpm store without network' },
        ],
      },
      {
        name: 'add',
        description: 'Install a package and add it to package.json',
        flags: [
          { names: ['-D', '--save-dev'], description: 'Save to devDependencies' },
          { names: ['-E', '--save-exact'], description: 'Pin exact dependency version' },
          { names: ['-w', '--workspace-root'], description: 'Add to workspace root package.json' },
        ],
      },
      { name: 'remove', aliases: ['rm'], description: 'Remove packages from node_modules and package.json' },
      { name: 'run', description: 'Run a script defined in package.json', argGenerator: 'project-scripts' },
      { name: 'exec', description: 'Execute a local binary in node_modules/.bin' },
      { name: 'dlx', description: 'Fetch and run a package binary without installing' },
      { name: 'test', description: 'Run package.json test script' },
      { name: 'dev', description: 'Run package.json dev script' },
      { name: 'build', description: 'Run package.json build script' },
      { name: 'outdated', description: 'Check for outdated packages' },
      { name: 'update', aliases: ['up'], description: 'Update packages to latest allowed versions' },
      { name: 'list', aliases: ['ls'], description: 'List installed packages' },
      { name: 'audit', description: 'Check installed packages for known security issues' },
    ],
  },
  {
    command: 'npm',
    description: 'Node.js package manager',
    documentation: 'Usage: npm <command> [args]',
    flags: [
      { names: ['--version', '-v'], description: 'Show npm version' },
      { names: ['--help', '-h'], description: 'Show npm usage help' },
    ],
    subcommands: [
      {
        name: 'install',
        aliases: ['i'],
        description: 'Install project dependencies or add a package',
        flags: [
          { names: ['--save-dev', '-D'], description: 'Add to devDependencies' },
          { names: ['--save-exact', '-E'], description: 'Pin exact version' },
          { names: ['--omit=dev'], description: 'Skip devDependencies' },
        ],
      },
      { name: 'ci', description: 'Clean install from package-lock.json' },
      { name: 'run', description: 'Run a script from package.json', argGenerator: 'project-scripts' },
      { name: 'test', aliases: ['t'], description: 'Run package test script' },
      { name: 'start', description: 'Run package start script' },
      { name: 'uninstall', aliases: ['rm'], description: 'Remove a package' },
      { name: 'outdated', description: 'Check for outdated packages' },
      { name: 'audit', description: 'Run security vulnerability audit' },
      { name: 'view', aliases: ['info'], description: 'Inspect npm registry package metadata' },
      { name: 'init', description: 'Initialize a new package.json' },
    ],
  },
  {
    command: 'python',
    aliases: ['python3', 'py'],
    description: 'Python interpreter',
    argGenerator: 'paths',
    flags: [
      { names: ['-m'], description: 'Run library module as a script', takesValue: true, valueHint: 'module' },
      { names: ['-c'], description: 'Execute inline Python command string', takesValue: true, valueHint: 'code' },
      { names: ['--version', '-V'], description: 'Print Python version' },
      { names: ['-u'], description: 'Unbuffered stdout and stderr' },
      { names: ['-i'], description: 'Inspect interactively after running script' },
    ],
  },
  {
    command: 'pip',
    aliases: ['pip3'],
    description: 'Python package installer',
    subcommands: [
      {
        name: 'install',
        description: 'Install Python packages',
        flags: [
          { names: ['-r', '--requirement'], description: 'Install from requirements file', takesValue: true, valueHint: 'file' },
          { names: ['-e', '--editable'], description: 'Install project in editable mode', takesValue: true, valueHint: 'path' },
          { names: ['-U', '--upgrade'], description: 'Upgrade specified packages' },
          { names: ['--no-cache-dir'], description: 'Disable local wheel cache' },
        ],
      },
      { name: 'uninstall', description: 'Uninstall packages' },
      { name: 'list', description: 'List installed Python packages' },
      { name: 'freeze', description: 'Output installed packages in requirements format' },
      { name: 'show', description: 'Show information about installed packages' },
      { name: 'check', description: 'Verify installed packages have compatible dependencies' },
    ],
  },
  {
    command: 'uv',
    description: 'Ultra-fast Python package and project manager',
    documentation: 'Usage: uv <command> [args]\nManage Python environments, lockfiles, tools, and dependencies.',
    subcommands: [
      { name: 'run', description: 'Run a command or script in the project environment', argGenerator: 'project-scripts' },
      { name: 'sync', description: 'Sync project virtual environment with uv.lock' },
      {
        name: 'add',
        description: 'Add dependencies to pyproject.toml',
        flags: [
          { names: ['--dev'], description: 'Add to development dependency group' },
          { names: ['--frozen'], description: 'Do not update lockfile' },
        ],
      },
      { name: 'remove', description: 'Remove dependencies from pyproject.toml' },
      { name: 'lock', description: 'Update uv.lock for the project' },
      { name: 'venv', description: 'Create a virtual environment' },
      { name: 'init', description: 'Create a new Python project' },
      {
        name: 'pip',
        description: 'Manage Python packages with a pip-compatible interface',
        subcommands: [
          { name: 'install', description: 'Install packages into current venv' },
          { name: 'uninstall', description: 'Uninstall packages' },
          { name: 'list', description: 'List installed packages' },
          { name: 'freeze', description: 'Output installed packages' },
          { name: 'compile', description: 'Compile requirements.in into locked requirements.txt' },
        ],
      },
      {
        name: 'python',
        description: 'Manage Python versions',
        subcommands: [
          { name: 'list', description: 'List available Python installations' },
          { name: 'install', description: 'Download and install a Python version' },
          { name: 'pin', description: 'Pin project Python version' },
        ],
      },
      {
        name: 'tool',
        description: 'Run and install Python CLI tools',
        subcommands: [
          { name: 'run', description: 'Run a tool in an ephemeral environment' },
          { name: 'install', description: 'Install a CLI tool globally' },
          { name: 'list', description: 'List installed tools' },
        ],
      },
    ],
  },
  {
    command: 'docker',
    description: 'Container platform CLI',
    documentation: 'Usage: docker <command> [options]',
    subcommands: [
      {
        name: 'ps',
        description: 'List containers',
        flags: [
          { names: ['-a', '--all'], description: 'Show all containers (including stopped)' },
          { names: ['-q', '--quiet'], description: 'Only display container IDs' },
          { names: ['--format'], description: 'Pretty-print using Go template', takesValue: true },
        ],
      },
      {
        name: 'images',
        description: 'List local container images',
        flags: [
          { names: ['-a', '--all'], description: 'Show all images' },
          { names: ['--digests'], description: 'Show image digests' },
        ],
      },
      {
        name: 'run',
        description: 'Create and run a new container from an image',
        flags: [
          { names: ['-it'], description: 'Interactive terminal attached' },
          { names: ['-d', '--detach'], description: 'Run container in background' },
          { names: ['--rm'], description: 'Automatically remove container on exit' },
          { names: ['-p', '--publish'], description: 'Publish container port(s) to host', takesValue: true, valueHint: 'host:container' },
          { names: ['-v', '--volume'], description: 'Bind mount a volume', takesValue: true, valueHint: 'src:dst' },
          { names: ['--name'], description: 'Assign a name to the container', takesValue: true },
        ],
      },
      {
        name: 'exec',
        description: 'Execute a command in a running container',
        flags: [
          { names: ['-it'], description: 'Interactive TTY session' },
          { names: ['-u', '--user'], description: 'Username or UID', takesValue: true },
          { names: ['-w', '--workdir'], description: 'Working directory inside container', takesValue: true },
        ],
      },
      {
        name: 'build',
        description: 'Build an image from a Dockerfile',
        argGenerator: 'paths',
        flags: [
          { names: ['-t', '--tag'], description: 'Name and optional tag (name:tag)', takesValue: true },
          { names: ['-f', '--file'], description: 'Path to Dockerfile', takesValue: true, valueHint: 'file' },
          { names: ['--no-cache'], description: 'Do not use cache when building image' },
        ],
      },
      {
        name: 'compose',
        description: 'Define and run multi-container Docker applications',
        subcommands: [
          {
            name: 'up',
            description: 'Create and start containers',
            flags: [
              { names: ['-d', '--detach'], description: 'Detached mode (run in background)' },
              { names: ['--build'], description: 'Build images before starting' },
              { names: ['--remove-orphans'], description: 'Remove containers for undefined services' },
            ],
          },
          { name: 'down', description: 'Stop and remove containers and networks' },
          { name: 'ps', description: 'List compose containers' },
          {
            name: 'logs',
            description: 'View output from compose services',
            flags: [
              { names: ['-f', '--follow'], description: 'Follow log output' },
              { names: ['--tail'], description: 'Lines from end of logs', takesValue: true },
            ],
          },
          { name: 'restart', description: 'Restart service containers' },
          { name: 'build', description: 'Build or rebuild services' },
          { name: 'exec', description: 'Execute a command in a running service container' },
        ],
      },
      {
        name: 'logs',
        description: 'Fetch logs of a container',
        flags: [
          { names: ['-f', '--follow'], description: 'Follow log output' },
          { names: ['--tail'], description: 'Number of lines to show from the end', takesValue: true },
          { names: ['-t', '--timestamps'], description: 'Show timestamps' },
        ],
      },
      { name: 'stop', description: 'Stop one or more running containers' },
      { name: 'start', description: 'Start one or more stopped containers' },
      { name: 'rm', description: 'Remove one or more containers' },
      { name: 'rmi', description: 'Remove one or more images' },
      { name: 'pull', description: 'Download an image from a registry' },
      { name: 'inspect', description: 'Return low-level JSON metadata on Docker objects' },
      {
        name: 'system',
        description: 'Manage Docker system state',
        subcommands: [
          { name: 'df', description: 'Show Docker disk usage' },
          { name: 'prune', description: 'Remove unused data' },
          { name: 'info', description: 'Display system-wide Docker info' },
        ],
      },
    ],
  },
  {
    command: 'gh',
    description: 'GitHub CLI',
    documentation: 'Usage: gh <command> <subcommand> [flags]',
    subcommands: [
      {
        name: 'pr',
        description: 'Manage pull requests',
        subcommands: [
          { name: 'list', description: 'List pull requests in this repository' },
          { name: 'view', description: 'View a pull request' },
          { name: 'create', description: 'Create a pull request' },
          { name: 'checkout', description: 'Check out a pull request locally' },
          { name: 'checks', description: 'Show CI status for a pull request' },
          { name: 'diff', description: 'View changes in a pull request' },
          { name: 'merge', description: 'Merge a pull request' },
          { name: 'status', description: 'Show status of relevant pull requests' },
        ],
      },
      {
        name: 'issue',
        description: 'Manage issues',
        subcommands: [
          { name: 'list', description: 'List issues in this repository' },
          { name: 'view', description: 'View an issue' },
          { name: 'create', description: 'Create a new issue' },
          { name: 'status', description: 'Show status of relevant issues' },
        ],
      },
      {
        name: 'repo',
        description: 'Manage repositories',
        subcommands: [
          { name: 'view', description: 'View repository details' },
          { name: 'clone', description: 'Clone a repository locally' },
          { name: 'list', description: 'List repositories' },
        ],
      },
      {
        name: 'run',
        description: 'View details about GitHub Actions workflow runs',
        subcommands: [
          { name: 'list', description: 'List recent workflow runs' },
          { name: 'view', description: 'View a workflow run summary' },
          { name: 'watch', description: 'Watch a run until it completes' },
        ],
      },
      {
        name: 'workflow',
        description: 'View and trigger GitHub Actions workflows',
        subcommands: [
          { name: 'list', description: 'List workflows' },
          { name: 'view', description: 'View workflow summary' },
          { name: 'run', description: 'Create a workflow_dispatch event' },
        ],
      },
      { name: 'release', description: 'Manage GitHub releases' },
      { name: 'status', description: 'Print work assigned, mentioned, or needing review' },
      { name: 'browse', description: 'Open repository in the browser' },
      { name: 'api', description: 'Make an authenticated GitHub API request' },
    ],
  },
  // PowerShell core cmdlets
  {
    command: 'Get-ChildItem',
    aliases: ['gci', 'ls', 'dir'],
    description: 'Get items and child items in a directory or provider location',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Force'], description: 'Include hidden and system items' },
      { names: ['-Recurse'], description: 'Get items in all child containers' },
      { names: ['-Directory'], description: 'Return directories only' },
      { names: ['-File'], description: 'Return files only' },
      { names: ['-Filter'], description: 'Filter expression (e.g. *.ts)', takesValue: true },
      { names: ['-Depth'], description: 'Maximum recursion depth', takesValue: true },
    ],
  },
  {
    command: 'Get-Content',
    aliases: ['gc', 'cat'],
    description: 'Read content of a file',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-TotalCount', '-Head'], description: 'Read first N lines', takesValue: true },
      { names: ['-Tail'], description: 'Read last N lines', takesValue: true },
      { names: ['-Wait'], description: 'Follow appended lines in real time' },
      { names: ['-Raw'], description: 'Read entire file as a single string' },
      { names: ['-Encoding'], description: 'Character encoding (utf8, ascii, etc.)', takesValue: true },
    ],
  },
  {
    command: 'Select-String',
    aliases: ['sls'],
    description: 'Search text patterns in strings and files',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [
      { names: ['-Pattern'], description: 'Regex or literal pattern to match', takesValue: true },
      { names: ['-Path'], description: 'Target file path(s)', takesValue: true },
      { names: ['-SimpleMatch'], description: 'Match literal substring rather than regex' },
      { names: ['-CaseSensitive'], description: 'Perform case-sensitive match' },
      { names: ['-Context'], description: 'Lines of context before/after match', takesValue: true },
    ],
  },
  {
    command: 'Get-Process',
    aliases: ['gps', 'ps'],
    description: 'Get running processes on the local machine',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [
      { names: ['-Name'], description: 'Filter by process name', takesValue: true },
      { names: ['-Id'], description: 'Filter by process ID', takesValue: true },
    ],
  },
  {
    command: 'Set-Location',
    aliases: ['sl', 'cd'],
    description: 'Set the current working directory',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [{ names: ['-Path'], description: 'Target directory path', takesValue: true }],
  },
  {
    command: 'Test-Path',
    description: 'Determine whether all elements of a path exist',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-PathType'], description: 'Any, Container, or Leaf', takesValue: true },
    ],
  },
  {
    command: 'Get-Command',
    aliases: ['gcm'],
    description: 'Discover available commands, cmdlets, functions, and aliases',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [
      { names: ['-Name'], description: 'Command name or wildcard', takesValue: true },
      { names: ['-Module'], description: 'Filter by PowerShell module', takesValue: true },
    ],
  },
  {
    command: 'Invoke-RestMethod',
    aliases: ['irm'],
    description: 'Send HTTP/HTTPS request to a REST endpoint',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [
      { names: ['-Uri'], description: 'Request URL', takesValue: true },
      { names: ['-Method'], description: 'HTTP verb (Get, Post, Put, Delete)', takesValue: true },
      { names: ['-Headers'], description: 'Hashtable of HTTP headers', takesValue: true },
      { names: ['-Body'], description: 'Request payload', takesValue: true },
    ],
  },
  // Common cross-platform utilities
  {
    command: 'cd',
    description: 'Change current working directory',
    argGenerator: 'paths',
  },
  {
    command: 'ls',
    description: 'List directory contents',
    argGenerator: 'paths',
    flags: [
      { names: ['-la'], description: 'Long listing including hidden files' },
      { names: ['-lh'], description: 'Human-readable file sizes' },
      { names: ['-a', '--all'], description: 'Include entries starting with .' },
    ],
  },
  {
    command: 'rg',
    description: 'ripgrep — fast recursive line-oriented search tool',
    argGenerator: 'paths',
    flags: [
      { names: ['-i', '--ignore-case'], description: 'Case-insensitive search' },
      { names: ['-F', '--fixed-strings'], description: 'Treat pattern as literal string' },
      { names: ['-g', '--glob'], description: 'Include or exclude files matching glob', takesValue: true },
      { names: ['-n', '--line-number'], description: 'Show line numbers' },
      { names: ['--files'], description: 'List files that would be searched' },
    ],
  },
  {
    command: 'node',
    description: 'Node.js JavaScript runtime',
    argGenerator: 'paths',
    flags: [
      { names: ['-e', '--eval'], description: 'Evaluate inline JavaScript string', takesValue: true },
      { names: ['-v', '--version'], description: 'Print Node.js version' },
      { names: ['--watch'], description: 'Restart process when imported files change' },
      { names: ['--test'], description: 'Run built-in Node test runner' },
    ],
  },
  {
    command: 'code',
    description: 'Open files or folders in Visual Studio Code',
    argGenerator: 'paths',
    flags: [
      { names: ['-r', '--reuse-window'], description: 'Force opening in the last active window' },
      { names: ['-n', '--new-window'], description: 'Open a new window' },
      { names: ['-d', '--diff'], description: 'Compare two files' },
    ],
  },
  {
    command: 'curl',
    description: 'Transfer data from or to a server',
    flags: [
      { names: ['-X', '--request'], description: 'Specify HTTP request method', takesValue: true },
      { names: ['-H', '--header'], description: 'Add custom HTTP header', takesValue: true },
      { names: ['-I', '--head'], description: 'Fetch HTTP response headers only' },
      { names: ['-L', '--location'], description: 'Follow redirects' },
      { names: ['-s', '--silent'], description: 'Silent mode' },
      { names: ['-o', '--output'], description: 'Write output to file', takesValue: true },
    ],
  },
];

export const BUILTIN_CLI_SPECS: readonly DeclarativeCliSpec[] = [
  ...RAW_CLI_SPECS,
  ...EXTENDED_RAW_CLI_SPECS,
].map((spec) => DeclarativeCliSpecSchema.parse(spec));

const SPEC_LOOKUP = new Map<string, DeclarativeCliSpec>();
for (const spec of BUILTIN_CLI_SPECS) {
  SPEC_LOOKUP.set(spec.command.toLowerCase(), spec);
  if (spec.aliases) {
    for (const alias of spec.aliases) {
      if (!SPEC_LOOKUP.has(alias.toLowerCase())) {
        SPEC_LOOKUP.set(alias.toLowerCase(), spec);
      }
    }
  }
}

export function findCliSpec(commandName: string, shellKind?: string): DeclarativeCliSpec | undefined {
  const key = commandName.toLowerCase().replace(/\.exe$/i, '');
  // Match shell-compatible spec first when multiple exist (e.g. PowerShell ls vs Unix ls)
  if (shellKind) {
    const exact = BUILTIN_CLI_SPECS.find(
      (s) =>
        (s.command.toLowerCase() === key || s.aliases?.some((a) => a.toLowerCase() === key)) &&
        (!s.compatibleShells || s.compatibleShells.includes(shellKind as never))
    );
    if (exact) return exact;
  }
  return SPEC_LOOKUP.get(key);
}
