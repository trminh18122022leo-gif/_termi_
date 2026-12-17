import type { DeclarativeCliSpec } from '../engine/security.js';

/**
 * Extended offline CLI specifications covering languages, build systems,
 * package managers, PowerShell, Windows utilities, POSIX filesystem/text tools,
 * archives, networking, security/crypto, cloud/containers, and databases.
 */
export const EXTENDED_RAW_CLI_SPECS: DeclarativeCliSpec[] = [
  // =========================================================================
  // 1. JS / TS / PACKAGE MANAGERS & RUNTIMES
  // =========================================================================
  {
    command: 'yarn',
    description: 'Fast, reliable JavaScript/TypeScript package manager',
    documentation: 'Usage: yarn [command] [flags]\nManages dependencies, workspaces, and package.json scripts.',
    argGenerator: 'project-scripts',
    flags: [
      { names: ['--version', '-v'], description: 'Show Yarn version' },
      { names: ['--cwd'], description: 'Run as if invoked in target directory', takesValue: true, valueHint: 'dir' },
    ],
    subcommands: [
      {
        name: 'install',
        description: 'Install dependencies from yarn.lock',
        flags: [{ names: ['--immutable', '--frozen-lockfile'], description: 'Fail if lockfile needs changes' }],
      },
      {
        name: 'add',
        description: 'Add a package to dependencies',
        flags: [
          { names: ['-D', '--dev'], description: 'Add to devDependencies' },
          { names: ['-E', '--exact'], description: 'Pin exact version' },
        ],
      },
      { name: 'remove', description: 'Remove a dependency from package.json' },
      { name: 'run', description: 'Execute a defined package.json script', argGenerator: 'project-scripts' },
      { name: 'dlx', description: 'Run a package binary without installing' },
      { name: 'workspace', description: 'Run a command inside a specific workspace' },
      { name: 'up', description: 'Upgrade dependencies interactively' },
      { name: 'why', description: 'Explain why a package is installed' },
    ],
  },
  {
    command: 'bun',
    description: 'All-in-one JavaScript/TypeScript runtime, bundler, test runner & package manager',
    documentation: 'Usage: bun <command|script> [args]',
    argGenerator: 'project-scripts',
    flags: [
      { names: ['--version', '-v'], description: 'Print Bun version' },
      { names: ['--watch'], description: 'Auto-restart on file changes' },
      { names: ['--hot'], description: 'Enable hot module reloading' },
    ],
    subcommands: [
      { name: 'run', description: 'Run a TypeScript/JavaScript file or package.json script', argGenerator: 'project-scripts' },
      { name: 'install', aliases: ['i'], description: 'Install all dependencies', flags: [{ names: ['--frozen-lockfile'], description: 'Disallow lockfile modifications' }] },
      { name: 'add', description: 'Add dependency', flags: [{ names: ['-d', '--dev'], description: 'Add as devDependency' }] },
      { name: 'remove', aliases: ['rm'], description: 'Remove dependency' },
      { name: 'test', description: 'Run built-in Bun test runner' },
      { name: 'build', description: 'Bundle TypeScript/JavaScript for production' },
      { name: 'x', description: 'Execute a package binary (bunx)' },
      { name: 'init', description: 'Scaffold a new Bun project' },
    ],
  },
  {
    command: 'npx',
    description: 'Execute a package binary from local node_modules or npm registry',
    documentation: 'Usage: npx [options] <pkg>[@version] [args]',
    flags: [
      { names: ['-y', '--yes'], description: 'Automatically accept package download prompt' },
      { names: ['--no-install'], description: 'Only execute if already installed locally' },
      { names: ['-p', '--package'], description: 'Specify package(s) to provide binary', takesValue: true },
    ],
  },
  {
    command: 'corepack',
    description: 'Zero-runtime-dependency Node.js package manager shim (pnpm, yarn)',
    documentation: 'Usage: corepack <enable|prepare|pnpm|yarn> [args]',
    subcommands: [
      { name: 'enable', description: 'Add package manager shims to Node.js bin directory' },
      { name: 'disable', description: 'Remove Corepack shims' },
      { name: 'prepare', description: 'Download and activate a pinned package manager version' },
      { name: 'pnpm', description: 'Invoke workspace-pinned pnpm version' },
      { name: 'yarn', description: 'Invoke workspace-pinned yarn version' },
    ],
  },
  {
    command: 'tsc',
    description: 'TypeScript compiler and static type checker',
    documentation: 'Usage: tsc [options] [files...]',
    argGenerator: 'paths',
    flags: [
      { names: ['--noEmit'], description: 'Typecheck only without emitting JS files' },
      { names: ['-p', '--project'], description: 'Compile using specified tsconfig.json', takesValue: true, valueHint: 'tsconfig' },
      { names: ['-w', '--watch'], description: 'Watch input files and recompile incrementally' },
      { names: ['--init'], description: 'Create a default tsconfig.json file' },
      { names: ['--build', '-b'], description: 'Build composite project references' },
      { names: ['--strict'], description: 'Enable all strict type-checking options' },
    ],
  },
  {
    command: 'tsx',
    description: 'Execute TypeScript files directly with esbuild',
    documentation: 'Usage: tsx [options] <script.ts>',
    argGenerator: 'paths',
    flags: [
      { names: ['watch'], description: 'Re-run script on file changes' },
      { names: ['--tsconfig'], description: 'Path to custom tsconfig.json', takesValue: true },
    ],
  },
  {
    command: 'pytest',
    description: 'Python testing framework runner',
    documentation: 'Usage: pytest [options] [file_or_dir]',
    argGenerator: 'paths',
    flags: [
      { names: ['-v', '--verbose'], description: 'Increase output verbosity' },
      { names: ['-k'], description: 'Run tests matching substring expression', takesValue: true, valueHint: 'expr' },
      { names: ['-m'], description: 'Run tests matching given mark expression', takesValue: true },
      { names: ['-x', '--exitfirst'], description: 'Stop immediately on first failure' },
      { names: ['-s'], description: 'Disable stdout capture (show print statements)' },
      { names: ['--lf', '--last-failed'], description: 'Rerun only tests that failed last time' },
      { names: ['--cov'], description: 'Measure code coverage (requires pytest-cov)', takesValue: true },
    ],
  },

  // =========================================================================
  // 2. SYSTEMS LANGUAGES & BUILD TOOLCHAINS (RUST, GO, .NET, JAVA, C/C++)
  // =========================================================================
  {
    command: 'cargo',
    description: 'Rust package manager and build system',
    documentation: 'Usage: cargo <command> [options]',
    subcommands: [
      { name: 'new', description: 'Create a new Cargo package directory' },
      { name: 'init', description: 'Initialize Cargo package in current directory' },
      { name: 'check', aliases: ['c'], description: 'Fast type & borrow check without producing binary' },
      {
        name: 'build',
        aliases: ['b'],
        description: 'Compile current package and dependencies',
        flags: [
          { names: ['--release', '-r'], description: 'Build optimized release artifacts' },
          { names: ['--workspace'], description: 'Build all packages in workspace' },
        ],
      },
      { name: 'run', aliases: ['r'], description: 'Build and execute the default binary target', flags: [{ names: ['--release'], description: 'Run optimized build' }] },
      { name: 'test', aliases: ['t'], description: 'Run unit, integration, and doc tests', flags: [{ names: ['--nocapture'], description: 'Show stdout from passing tests' }] },
      { name: 'fmt', description: 'Format Rust source code with rustfmt' },
      { name: 'clippy', description: 'Run Clippy lints to catch common mistakes' },
      { name: 'add', description: 'Add crate dependencies to Cargo.toml' },
      { name: 'update', description: 'Update dependencies in Cargo.lock' },
      { name: 'clean', description: 'Remove target build artifacts directory' },
      { name: 'doc', description: 'Build local documentation for package and deps', flags: [{ names: ['--open'], description: 'Open generated docs in browser' }] },
    ],
  },
  {
    command: 'rustup',
    description: 'Rust toolchain installer and version manager',
    documentation: 'Usage: rustup <command> [args]',
    subcommands: [
      { name: 'show', description: 'Show active and installed Rust toolchains' },
      { name: 'update', description: 'Update installed Rust toolchains and rustup' },
      { name: 'toolchain', description: 'Install, uninstall, or list toolchains', subcommands: [{ name: 'list', description: 'List installed toolchains' }, { name: 'install', description: 'Install a toolchain (stable, nightly)' }] },
      { name: 'target', description: 'Manage cross-compilation targets', subcommands: [{ name: 'list', description: 'List targets' }, { name: 'add', description: 'Install a target triple' }] },
      { name: 'component', description: 'Manage toolchain components (clippy, rustfmt, rust-analyzer)' },
      { name: 'default', description: 'Set the default Rust toolchain' },
    ],
  },
  {
    command: 'go',
    description: 'Go language toolchain and module manager',
    documentation: 'Usage: go <command> [arguments]',
    subcommands: [
      { name: 'run', description: 'Compile and run Go package/file', argGenerator: 'paths' },
      { name: 'build', description: 'Compile packages and dependencies', flags: [{ names: ['-o'], description: 'Output binary path', takesValue: true }] },
      { name: 'test', description: 'Run Go test suites', flags: [{ names: ['-v'], description: 'Verbose output' }, { names: ['-race'], description: 'Enable data race detector' }, { names: ['-cover'], description: 'Show coverage percentage' }] },
      {
        name: 'mod',
        description: 'Module maintenance commands',
        subcommands: [
          { name: 'init', description: 'Initialize new go.mod in current directory' },
          { name: 'tidy', description: 'Add missing and remove unused modules' },
          { name: 'download', description: 'Download modules to local cache' },
        ],
      },
      { name: 'get', description: 'Add or upgrade module dependencies' },
      { name: 'fmt', description: 'Format Go source files' },
      { name: 'vet', description: 'Report likely programming mistakes' },
      { name: 'version', description: 'Print Go version' },
      { name: 'env', description: 'Print Go environment variables' },
    ],
  },
  {
    command: 'dotnet',
    description: '.NET SDK CLI for C#, F#, ASP.NET, and cross-platform apps',
    documentation: 'Usage: dotnet [command] [options]',
    subcommands: [
      { name: 'new', description: 'Create a new .NET project or file from template' },
      { name: 'restore', description: 'Restore NuGet dependencies' },
      { name: 'build', description: 'Build a .NET project or solution', flags: [{ names: ['-c', '--configuration'], description: 'Debug or Release', takesValue: true }] },
      { name: 'run', description: 'Build and run a .NET project', flags: [{ names: ['--project'], description: 'Path to .csproj', takesValue: true }] },
      { name: 'test', description: 'Run unit tests with VSTest / MTP', flags: [{ names: ['--filter'], description: 'Filter tests by expression', takesValue: true }] },
      { name: 'publish', description: 'Publish self-contained or framework-dependent deployment' },
      { name: 'watch', description: 'Rebuild and restart on file edits' },
      { name: 'add', description: 'Add NuGet package or project reference' },
      { name: 'tool', description: 'Install or manage .NET CLI tools' },
      { name: 'format', description: 'Apply code style and formatting fixes' },
      { name: 'clean', description: 'Clean build outputs' },
    ],
    flags: [
      { names: ['--info'], description: 'Display installed .NET SDKs, runtimes, and OS info' },
      { names: ['--list-sdks'], description: 'List installed .NET SDK versions' },
    ],
  },
  {
    command: 'java',
    description: 'Java Virtual Machine application launcher',
    documentation: 'Usage: java [options] <MainClass> | -jar <app.jar>',
    argGenerator: 'paths',
    flags: [
      { names: ['-version', '--version'], description: 'Print JDK/JRE version' },
      { names: ['-jar'], description: 'Execute a packaged JAR archive', takesValue: true, valueHint: 'file.jar' },
      { names: ['-cp', '-classpath'], description: 'Class search path of directories and JARs', takesValue: true },
      { names: ['-Xmx'], description: 'Maximum heap memory size (e.g. -Xmx2g)' },
    ],
  },
  {
    command: 'mvn',
    description: 'Apache Maven Java project build and dependency tool',
    documentation: 'Usage: mvn [options] [<goal(s)>] [<phase(s)>]',
    subcommands: [
      { name: 'clean', description: 'Remove target build directory' },
      { name: 'compile', description: 'Compile project source code' },
      { name: 'test', description: 'Run project unit tests' },
      { name: 'package', description: 'Package compiled code into JAR/WAR' },
      { name: 'verify', description: 'Run integration tests and quality checks' },
      { name: 'install', description: 'Install built artifact into local ~/.m2 repo' },
    ],
    flags: [
      { names: ['-DskipTests'], description: 'Compile tests but skip executing them' },
      { names: ['-o', '--offline'], description: 'Work offline using local cache' },
    ],
  },
  {
    command: 'gradle',
    aliases: ['gradlew'],
    description: 'Gradle build automation tool for JVM, Android, and multi-language projects',
    documentation: 'Usage: gradle [task...] [options]',
    subcommands: [
      { name: 'build', description: 'Assemble and test this project' },
      { name: 'clean', description: 'Delete the build directory' },
      { name: 'test', description: 'Run unit tests' },
      { name: 'tasks', description: 'List runnable project tasks' },
      { name: 'dependencies', description: 'Display dependency resolution tree' },
    ],
    flags: [
      { names: ['--refresh-dependencies'], description: 'Refresh cached dependencies' },
      { names: ['--info'], description: 'Set log level to info' },
    ],
  },
  {
    command: 'cmake',
    description: 'Cross-platform C/C++ build system generator',
    documentation: 'Usage: cmake -S <src> -B <build> | cmake --build <build>',
    argGenerator: 'paths',
    flags: [
      { names: ['-S'], description: 'Path to source directory', takesValue: true, valueHint: 'src' },
      { names: ['-B'], description: 'Path to build directory', takesValue: true, valueHint: 'build' },
      { names: ['--build'], description: 'Build an already-configured CMake binary tree', takesValue: true, valueHint: 'build' },
      { names: ['--config'], description: 'Build configuration (Debug, Release)', takesValue: true },
      { names: ['-G'], description: 'Specify build system generator (Ninja, Visual Studio)', takesValue: true },
      { names: ['--install'], description: 'Install built project artifacts', takesValue: true },
    ],
  },
  {
    command: 'gcc',
    aliases: ['g++', 'clang'],
    description: 'GNU/Clang C and C++ compiler',
    documentation: 'Usage: gcc [options] <source.c> -o <output>',
    argGenerator: 'paths',
    flags: [
      { names: ['-o'], description: 'Place compiled output into <file>', takesValue: true, valueHint: 'out' },
      { names: ['-Wall', '-Wextra'], description: 'Enable common compiler warnings' },
      { names: ['-O2', '-O3'], description: 'Enable compiler optimizations' },
      { names: ['-g'], description: 'Include debugging symbols' },
      { names: ['-std='], description: 'Specify C/C++ standard (e.g. -std=c++20)' },
    ],
  },
  {
    command: 'make',
    description: 'GNU Make build automation utility',
    documentation: 'Usage: make [options] [target...]',
    flags: [
      { names: ['-j'], description: 'Run N jobs in parallel', takesValue: true, valueHint: 'jobs' },
      { names: ['-f', '--file'], description: 'Read specified Makefile', takesValue: true },
      { names: ['-n', '--dry-run'], description: 'Print commands without executing them' },
    ],
  },

  // =========================================================================
  // 3. OS PACKAGE MANAGERS & ENVIRONMENT MANAGERS
  // =========================================================================
  {
    command: 'winget',
    description: 'Windows Package Manager CLI',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    documentation: 'Usage: winget <command> [options]\nInstall, search, upgrade, and manage Windows applications.',
    subcommands: [
      { name: 'search', description: 'Find available packages by name or ID' },
      {
        name: 'install',
        description: 'Install a package by exact ID or name',
        flags: [
          { names: ['--id'], description: 'Match exact package identifier', takesValue: true },
          { names: ['-e', '--exact'], description: 'Require exact case-sensitive match' },
          { names: ['--accept-package-agreements'], description: 'Accept package license terms' },
          { names: ['--accept-source-agreements'], description: 'Accept source terms' },
        ],
      },
      { name: 'list', description: 'Display installed applications tracked by WinGet' },
      { name: 'upgrade', description: 'Check or upgrade installed packages', flags: [{ names: ['--all'], description: 'Upgrade all available packages' }] },
      { name: 'uninstall', description: 'Uninstall an installed package' },
      { name: 'show', description: 'Show package metadata, publisher, and installer URL' },
      { name: 'export', description: 'Export installed packages to JSON manifest' },
      { name: 'source', description: 'Manage WinGet package sources' },
    ],
  },
  {
    command: 'scoop',
    description: 'Command-line installer for Windows developer tools',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    documentation: 'Usage: scoop <command> [args]',
    subcommands: [
      { name: 'search', description: 'Search available apps across configured buckets' },
      { name: 'install', description: 'Install an app in user scope without UAC' },
      { name: 'uninstall', description: 'Uninstall an app' },
      { name: 'list', description: 'List installed Scoop apps' },
      { name: 'update', description: 'Update Scoop or specific installed apps' },
      { name: 'status', description: 'Show outdated apps and status' },
      { name: 'bucket', description: 'Manage Scoop app buckets (main, extras, versions)' },
      { name: 'cleanup', description: 'Remove old versions of installed apps' },
    ],
  },
  {
    command: 'choco',
    description: 'Chocolatey package manager for Windows',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    documentation: 'Usage: choco <command> [args]',
    subcommands: [
      { name: 'search', description: 'Search packages in Chocolatey repository' },
      { name: 'install', description: 'Install package(s)' },
      { name: 'upgrade', description: 'Upgrade installed package(s)' },
      { name: 'uninstall', description: 'Uninstall package(s)' },
      { name: 'list', description: 'List locally installed Chocolatey packages' },
      { name: 'outdated', description: 'Show outdated Chocolatey packages' },
      { name: 'info', description: 'Show package details' },
    ],
  },
  {
    command: 'mise',
    description: 'Polyglot dev tools, runtimes, env vars & task manager',
    documentation: 'Usage: mise <command> [args]',
    subcommands: [
      { name: 'use', description: 'Install and pin a tool version in mise.toml' },
      { name: 'install', description: 'Install all tool versions defined in mise.toml' },
      { name: 'ls', description: 'List installed and active runtime versions' },
      { name: 'doctor', description: 'Check mise setup and PATH shims' },
      { name: 'run', description: 'Run a project task defined in mise.toml' },
      { name: 'upgrade', description: 'Upgrade installed tools to latest matching versions' },
    ],
  },
  {
    command: 'wsl',
    description: 'Windows Subsystem for Linux manager and launcher',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    documentation: 'Usage: wsl [options] [command]\nManage Linux distributions and execute Linux commands from Windows.',
    flags: [
      { names: ['-l', '--list'], description: 'List installed WSL distributions' },
      { names: ['-v', '--verbose'], description: 'Show state and WSL version alongside -l' },
      { names: ['-d', '--distribution'], description: 'Run inside specified distribution', takesValue: true, valueHint: 'distro' },
      { names: ['-u', '--user'], description: 'Run as specified Linux user', takesValue: true },
      { names: ['--shutdown'], description: 'Immediately terminate all running WSL distributions and VM' },
      { names: ['--status'], description: 'Show WSL general status and kernel version' },
      { names: ['--update'], description: 'Update the WSL kernel package' },
    ],
  },
  {
    command: 'brew',
    description: 'Homebrew package manager for macOS and Linux',
    compatibleShells: ['bash', 'zsh', 'fish'],
    subcommands: [
      { name: 'search', description: 'Search formulae and casks' },
      { name: 'install', description: 'Install a formula or cask' },
      { name: 'uninstall', description: 'Uninstall a formula or cask' },
      { name: 'update', description: 'Fetch newest version of Homebrew and formulae' },
      { name: 'upgrade', description: 'Upgrade outdated formulae and casks' },
      { name: 'list', description: 'List installed formulae and casks' },
      { name: 'doctor', description: 'Check system for potential Homebrew issues' },
      { name: 'services', description: 'Manage background services' },
    ],
  },
  {
    command: 'apt',
    description: 'Debian/Ubuntu APT package manager',
    compatibleShells: ['bash', 'zsh', 'fish'],
    subcommands: [
      { name: 'update', description: 'Update local package index from repositories' },
      { name: 'upgrade', description: 'Upgrade all upgradable packages' },
      { name: 'install', description: 'Install one or more packages' },
      { name: 'remove', description: 'Remove packages (keeping config files)' },
      { name: 'purge', description: 'Remove packages including config files' },
      { name: 'search', description: 'Search package descriptions' },
      { name: 'list', description: 'List packages (--installed / --upgradable)' },
      { name: 'autoremove', description: 'Remove unused automatic dependencies' },
    ],
  },

  // =========================================================================
  // 4. POWERSHELL ADDITIONAL CORE CMDLETS
  // =========================================================================
  {
    command: 'Set-Content',
    aliases: ['sc'],
    description: 'Write or replace content in a file',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Path'], description: 'Target file path', takesValue: true },
      { names: ['-Value'], description: 'Content to write', takesValue: true },
      { names: ['-Encoding'], description: 'File encoding (utf8, ascii)', takesValue: true },
    ],
  },
  {
    command: 'Copy-Item',
    aliases: ['cpi', 'cp'],
    description: 'Copy files or directories from one location to another',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Recurse'], description: 'Copy directories and all child items' },
      { names: ['-Force'], description: 'Overwrite read-only or existing targets' },
      { names: ['-Destination'], description: 'Destination path', takesValue: true },
    ],
  },
  {
    command: 'Move-Item',
    aliases: ['mi', 'mv'],
    description: 'Move or rename files and directories',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Force'], description: 'Overwrite existing destination item' },
      { names: ['-Destination'], description: 'Target destination path', takesValue: true },
    ],
  },
  {
    command: 'Remove-Item',
    aliases: ['ri', 'del', 'rm'],
    description: 'Delete files, folders, registry keys, or variables',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Recurse'], description: 'Delete directories and all child items' },
      { names: ['-Force'], description: 'Delete hidden or read-only items' },
      { names: ['-WhatIf'], description: 'Preview what would be deleted without deleting' },
    ],
  },
  {
    command: 'New-Item',
    aliases: ['ni'],
    description: 'Create a new file, directory, or symbolic link',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-ItemType'], description: 'File, Directory, SymbolicLink', takesValue: true },
      { names: ['-Path'], description: 'Target path to create', takesValue: true },
      { names: ['-Force'], description: 'Create parent directories if missing' },
    ],
  },
  {
    command: 'Stop-Process',
    aliases: ['spps', 'kill'],
    description: 'Stop one or more running processes by ID or name',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [
      { names: ['-Id'], description: 'Process ID (PID) to terminate', takesValue: true },
      { names: ['-Name'], description: 'Process name to terminate', takesValue: true },
      { names: ['-Force'], description: 'Terminate without confirmation prompt' },
      { names: ['-WhatIf'], description: 'Preview target processes without stopping' },
    ],
  },
  {
    command: 'Get-NetTCPConnection',
    description: 'Inspect active TCP sockets and listening ports on Windows',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [
      { names: ['-State'], description: 'Filter by state (Listen, Established)', takesValue: true },
      { names: ['-LocalPort'], description: 'Filter by local port number', takesValue: true },
      { names: ['-OwningProcess'], description: 'Filter by PID', takesValue: true },
    ],
  },
  {
    command: 'Get-FileHash',
    description: 'Compute cryptographic hash (SHA256, SHA512, MD5) of a file',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Algorithm'], description: 'SHA256, SHA512, SHA1, MD5', takesValue: true },
      { names: ['-Path'], description: 'Target file path', takesValue: true },
    ],
  },
  {
    command: 'Compress-Archive',
    description: 'Create a compressed .zip archive from files or directories',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Path'], description: 'Source file(s) or folder(s)', takesValue: true },
      { names: ['-DestinationPath'], description: 'Output .zip file path', takesValue: true },
      { names: ['-Force'], description: 'Overwrite existing archive' },
    ],
  },
  {
    command: 'Expand-Archive',
    description: 'Extract files from a .zip archive',
    compatibleShells: ['pwsh', 'powershell'],
    argGenerator: 'paths',
    flags: [
      { names: ['-Path'], description: 'Input .zip file path', takesValue: true },
      { names: ['-DestinationPath'], description: 'Target extraction directory', takesValue: true },
      { names: ['-Force'], description: 'Overwrite existing files' },
    ],
  },
  {
    command: 'Get-Service',
    aliases: ['gsv'],
    description: 'Inspect Windows services and their running state',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [{ names: ['-Name'], description: 'Service name or wildcard (e.g. ssh-agent)', takesValue: true }],
  },
  {
    command: 'Get-Help',
    description: 'Display authoritative built-in help for PowerShell cmdlets and topics',
    compatibleShells: ['pwsh', 'powershell'],
    flags: [
      { names: ['-Examples'], description: 'Show usage examples only' },
      { names: ['-Full'], description: 'Show complete parameter documentation' },
      { names: ['-Online'], description: 'Open official Microsoft Learn doc in browser' },
    ],
  },

  // =========================================================================
  // 5. WINDOWS DIAGNOSTICS & CMD UTILITIES
  // =========================================================================
  {
    command: 'robocopy',
    description: 'Robust multi-threaded file and directory copy for Windows',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    documentation: 'Usage: robocopy <source> <destination> [file...] [options]',
    argGenerator: 'paths',
    flags: [
      { names: ['/E'], description: 'Copy subdirectories including empty ones' },
      { names: ['/MIR'], description: 'Mirror directory tree (deletes extra destination files — destructive!)' },
      { names: ['/MT:8'], description: 'Multi-threaded copy (8 threads)' },
      { names: ['/XD'], description: 'Exclude directories matching names/paths', takesValue: true },
      { names: ['/L'], description: 'Dry-run list only without copying or deleting' },
    ],
  },
  {
    command: 'netstat',
    description: 'Display active network connections, routing tables, and listening ports',
    documentation: 'Usage: netstat [-ano] [-p TCP|UDP]',
    flags: [
      { names: ['-a'], description: 'Display all connections and listening ports' },
      { names: ['-n'], description: 'Display numeric addresses and port numbers' },
      { names: ['-o'], description: 'Display owning process ID (PID) on Windows' },
      { names: ['-p'], description: 'Filter by protocol (TCP, UDP, TCPv6)', takesValue: true },
    ],
  },
  {
    command: 'tasklist',
    description: 'List currently running processes and memory usage on Windows',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    flags: [
      { names: ['/FI'], description: 'Filter output (e.g. "IMAGENAME eq node.exe")', takesValue: true },
      { names: ['/FO'], description: 'Output format: TABLE, LIST, CSV', takesValue: true },
      { names: ['/SVC'], description: 'Show services hosted in each process' },
    ],
  },
  {
    command: 'taskkill',
    description: 'Terminate Windows processes by PID or image name',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    flags: [
      { names: ['/PID'], description: 'Process ID to terminate', takesValue: true },
      { names: ['/IM'], description: 'Image name to terminate (e.g. node.exe)', takesValue: true },
      { names: ['/T'], description: 'Terminate child process tree' },
      { names: ['/F'], description: 'Forcefully terminate process' },
    ],
  },
  {
    command: 'ipconfig',
    description: 'Display and manage Windows TCP/IP network configuration and DNS cache',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
    flags: [
      { names: ['/all'], description: 'Show full adapter, MAC, DHCP, and DNS details' },
      { names: ['/flushdns'], description: 'Flush local DNS resolver cache' },
      { names: ['/displaydns'], description: 'Display cached DNS records' },
    ],
  },
  {
    command: 'ping',
    description: 'Send ICMP echo requests to test host reachability and RTT latency',
    flags: [
      { names: ['-n'], description: 'Number of echo requests (Windows)', takesValue: true },
      { names: ['-c'], description: 'Number of echo requests (Unix)', takesValue: true },
      { names: ['-t'], description: 'Continuous ping until Ctrl+C (Windows)' },
    ],
  },
  {
    command: 'nslookup',
    description: 'Query DNS servers for A, AAAA, MX, TXT, and CNAME records',
    flags: [{ names: ['-type='], description: 'Specify DNS record type (A, MX, TXT, NS)' }],
  },
  {
    command: 'where',
    description: 'Locate executable files matching a pattern on Windows PATH',
    compatibleShells: ['cmd', 'pwsh', 'powershell'],
  },
  {
    command: 'systeminfo',
    description: 'Display detailed Windows OS, CPU, RAM, hotfix, and boot configuration',
    compatibleShells: ['pwsh', 'powershell', 'cmd'],
  },

  // =========================================================================
  // 6. POSIX FILESYSTEM, SEARCH, TEXT PROCESSING & ARCHIVES
  // =========================================================================
  {
    command: 'find',
    description: 'Search recursively for files and directories by name, type, size, or age',
    compatibleShells: ['bash', 'zsh', 'fish', 'git-bash'],
    argGenerator: 'paths',
    flags: [
      { names: ['-name'], description: 'Match filename pattern (case-sensitive)', takesValue: true },
      { names: ['-iname'], description: 'Match filename pattern (case-insensitive)', takesValue: true },
      { names: ['-type'], description: 'Filter by type: f (file), d (dir), l (symlink)', takesValue: true },
      { names: ['-maxdepth'], description: 'Limit directory traversal depth', takesValue: true },
      { names: ['-mtime'], description: 'Filter by modification time in days', takesValue: true },
    ],
  },
  {
    command: 'fd',
    description: 'Fast, user-friendly alternative to find respecting .gitignore',
    argGenerator: 'paths',
    flags: [
      { names: ['-e', '--extension'], description: 'Filter by file extension', takesValue: true },
      { names: ['-t', '--type'], description: 'Filter by type (f, d, l, x)', takesValue: true },
      { names: ['-H', '--hidden'], description: 'Include hidden files and directories' },
      { names: ['-I', '--no-ignore'], description: 'Show gitignored files' },
    ],
  },
  {
    command: 'grep',
    description: 'Search text patterns in files or piped standard input',
    argGenerator: 'paths',
    flags: [
      { names: ['-r', '-R'], description: 'Search recursively through directories' },
      { names: ['-n'], description: 'Prefix each line with line number' },
      { names: ['-i'], description: 'Case-insensitive matching' },
      { names: ['-E'], description: 'Extended regular expression syntax' },
      { names: ['-v'], description: 'Invert match (select non-matching lines)' },
      { names: ['-l'], description: 'Print matching file names only' },
    ],
  },
  {
    command: 'jq',
    description: 'Lightweight command-line JSON processor, filter, and formatter',
    documentation: 'Usage: jq [options] <filter> [file...]',
    argGenerator: 'paths',
    flags: [
      { names: ['-r', '--raw-output'], description: 'Output raw strings without JSON quotes' },
      { names: ['-c', '--compact-output'], description: 'Emit compact single-line JSON' },
      { names: ['-S', '--sort-keys'], description: 'Sort object keys alphabetically' },
      { names: ['-e', '--exit-status'], description: 'Set exit code based on output truthiness' },
    ],
  },
  {
    command: 'sed',
    description: 'Stream editor for filtering and transforming text line by line',
    argGenerator: 'paths',
    flags: [
      { names: ['-n'], description: 'Suppress automatic printing of pattern space' },
      { names: ['-E', '-r'], description: 'Use extended regular expressions' },
      { names: ['-i'], description: 'Edit files in place (caution: modifies file)' },
    ],
  },
  {
    command: 'awk',
    description: 'Pattern scanning and columnar text processing language',
    argGenerator: 'paths',
    flags: [
      { names: ['-F'], description: 'Set input field separator (e.g. -F",")', takesValue: true },
      { names: ['-v'], description: 'Assign an AWK variable before execution', takesValue: true },
    ],
  },
  {
    command: 'tar',
    description: 'Create, inspect, and extract tape/gzip/zstd archives',
    documentation: 'Usage: tar -czf archive.tar.gz <dir> | tar -xzf archive.tar.gz -C <dest>',
    argGenerator: 'paths',
    flags: [
      { names: ['-c', '--create'], description: 'Create a new archive' },
      { names: ['-x', '--extract'], description: 'Extract files from an archive' },
      { names: ['-t', '--list'], description: 'List contents of an archive without extracting' },
      { names: ['-z', '--gzip'], description: 'Filter archive through gzip' },
      { names: ['-v', '--verbose'], description: 'List processed files verbosely' },
      { names: ['-f', '--file'], description: 'Archive file path', takesValue: true },
      { names: ['-C'], description: 'Change to target directory before extracting', takesValue: true },
    ],
  },
  {
    command: '7z',
    description: '7-Zip high-compression archiver CLI (7z, zip, tar, gz)',
    subcommands: [
      { name: 'a', description: 'Add files to archive' },
      { name: 'x', description: 'Extract files with full directory paths' },
      { name: 'l', description: 'List contents of archive' },
      { name: 't', description: 'Test integrity of archive' },
    ],
  },
  {
    command: 'tree',
    description: 'Display directory hierarchy as an ASCII/Unicode tree',
    argGenerator: 'paths',
    flags: [
      { names: ['/F'], description: 'Display file names in each folder (Windows)' },
      { names: ['/A'], description: 'Use ASCII characters instead of extended (Windows)' },
      { names: ['-L'], description: 'Max display depth (Unix)', takesValue: true },
    ],
  },
  {
    command: 'chmod',
    description: 'Change file mode permissions on POSIX/WSL/Git Bash',
    compatibleShells: ['bash', 'zsh', 'fish', 'git-bash'],
    argGenerator: 'paths',
    flags: [{ names: ['-R'], description: 'Apply permission changes recursively' }],
  },
  {
    command: 'du',
    description: 'Estimate file and directory disk space usage',
    compatibleShells: ['bash', 'zsh', 'fish', 'git-bash'],
    argGenerator: 'paths',
    flags: [
      { names: ['-s'], description: 'Display only a summary total per argument' },
      { names: ['-h'], description: 'Human-readable sizes (K, M, G)' },
      { names: ['-d', '--max-depth'], description: 'Summarize up to depth N', takesValue: true },
    ],
  },
  {
    command: 'df',
    description: 'Report filesystem free and used disk space',
    compatibleShells: ['bash', 'zsh', 'fish', 'git-bash'],
    flags: [{ names: ['-h'], description: 'Human-readable sizes' }],
  },

  // =========================================================================
  // 7. NETWORKING, REMOTE ACCESS & SECURITY / CRYPTO
  // =========================================================================
  {
    command: 'ssh',
    description: 'OpenSSH secure remote shell client and tunnel manager',
    documentation: 'Usage: ssh [options] [user@]hostname [command]',
    flags: [
      { names: ['-i'], description: 'Select private key identity file', takesValue: true, valueHint: 'key_path' },
      { names: ['-p'], description: 'Remote SSH port number', takesValue: true, valueHint: 'port' },
      { names: ['-L'], description: 'Local port forwarding (localPort:host:remotePort)', takesValue: true },
      { names: ['-R'], description: 'Remote port forwarding', takesValue: true },
      { names: ['-N'], description: 'Do not execute remote command (tunnel only)' },
      { names: ['-T'], description: 'Disable pseudo-terminal allocation (e.g. git@github.com test)' },
      { names: ['-v'], description: 'Verbose debug output for connection diagnostics' },
    ],
  },
  {
    command: 'scp',
    description: 'Securely copy files between local and remote hosts over SSH',
    argGenerator: 'paths',
    flags: [
      { names: ['-r'], description: 'Recursively copy entire directories' },
      { names: ['-P'], description: 'Remote SSH port (capital -P)', takesValue: true },
      { names: ['-i'], description: 'Identity key file', takesValue: true },
    ],
  },
  {
    command: 'rsync',
    description: 'Fast incremental file transfer and directory synchronization',
    argGenerator: 'paths',
    flags: [
      { names: ['-a', '--archive'], description: 'Archive mode (recursive + preserve metadata)' },
      { names: ['-v', '--verbose'], description: 'Increase verbosity' },
      { names: ['-z', '--compress'], description: 'Compress data during transfer' },
      { names: ['--progress'], description: 'Show transfer progress per file' },
      { names: ['--dry-run', '-n'], description: 'Preview changes without modifying files' },
      { names: ['--delete'], description: 'Delete destination files not present in source (destructive)' },
    ],
  },
  {
    command: 'ssh-keygen',
    description: 'Generate, inspect fingerprints, and manage OpenSSH authentication keys',
    documentation: 'Usage: ssh-keygen -t ed25519 -C "email" | ssh-keygen -lf <key.pub>',
    flags: [
      { names: ['-t'], description: 'Key algorithm (ed25519 recommended, rsa)', takesValue: true },
      { names: ['-C'], description: 'Key comment (usually email or host label)', takesValue: true },
      { names: ['-f'], description: 'Output key file path', takesValue: true },
      { names: ['-l'], description: 'Show fingerprint of specified public key file' },
      { names: ['-p'], description: 'Change passphrase of an existing private key' },
      { names: ['-R'], description: 'Remove hostname entry from known_hosts', takesValue: true },
    ],
  },
  {
    command: 'ssh-add',
    description: 'Manage SSH private keys loaded in the active ssh-agent',
    flags: [
      { names: ['-l'], description: 'List fingerprints of identities loaded in ssh-agent' },
      { names: ['-L'], description: 'List public key parameters loaded in ssh-agent' },
      { names: ['-d'], description: 'Remove a specific identity from ssh-agent' },
      { names: ['-D'], description: 'Remove all identities from ssh-agent' },
    ],
  },
  {
    command: 'gpg',
    description: 'GnuPG OpenPGP encryption, commit signing, and key verification tool',
    documentation: 'Usage: gpg [options] [command]',
    flags: [
      { names: ['--list-keys', '-k'], description: 'List public keys in keyring' },
      { names: ['--list-secret-keys', '-K'], description: 'List private/signing keys in keyring' },
      { names: ['--fingerprint'], description: 'Display full 40-hex key fingerprints' },
      { names: ['--armor', '-a'], description: 'Create ASCII armored output' },
      { names: ['--export'], description: 'Export public key (never private keys)' },
      { names: ['--verify'], description: 'Verify a detached or clearsigned signature' },
      { names: ['--card-status'], description: 'Inspect hardware OpenPGP smartcard / YubiKey' },
    ],
  },
  {
    command: 'openssl',
    description: 'TLS/SSL certificate inspection, hashing, and cryptographic toolkit',
    subcommands: [
      { name: 's_client', description: 'Connect to TLS server and inspect certificate chain' },
      { name: 'x509', description: 'Inspect or convert X.509 certificates' },
      { name: 'rand', description: 'Generate cryptographically secure random bytes' },
      { name: 'dgst', description: 'Compute SHA256/SHA512 digests of files' },
    ],
  },
  {
    command: 'wget',
    description: 'Non-interactive network file downloader',
    flags: [
      { names: ['-O'], description: 'Write downloaded file to specified path', takesValue: true },
      { names: ['-c', '--continue'], description: 'Resume partially downloaded file' },
      { names: ['-q', '--quiet'], description: 'Quiet output' },
    ],
  },

  // =========================================================================
  // 8. CONTAINERS, KUBERNETES, CLOUD & INFRASTRUCTURE
  // =========================================================================
  {
    command: 'kubectl',
    description: 'Kubernetes cluster control-plane CLI',
    documentation: 'Usage: kubectl <command> [resource] [name] [flags]',
    flags: [
      { names: ['-n', '--namespace'], description: 'Target Kubernetes namespace', takesValue: true },
      { names: ['-A', '--all-namespaces'], description: 'Query across all namespaces' },
      { names: ['-o', '--output'], description: 'Output format (wide, yaml, json)', takesValue: true },
      { names: ['--context'], description: 'Use specific kubeconfig context', takesValue: true },
    ],
    subcommands: [
      { name: 'get', description: 'Display one or many resources (pods, svc, deploy, nodes)' },
      { name: 'describe', description: 'Show detailed events and metadata of a resource' },
      { name: 'logs', description: 'Print logs for a container in a pod', flags: [{ names: ['-f', '--follow'], description: 'Stream logs live' }, { names: ['--tail'], description: 'Last N lines', takesValue: true }] },
      { name: 'exec', description: 'Execute a command inside a running pod container' },
      { name: 'apply', description: 'Apply declarative YAML manifest to cluster', flags: [{ names: ['-f', '--filename'], description: 'Manifest file or directory', takesValue: true }] },
      { name: 'delete', description: 'Delete resources by file, name, or label' },
      { name: 'port-forward', description: 'Forward local port(s) to a pod or service' },
      { name: 'config', description: 'Inspect or switch kubeconfig contexts', subcommands: [{ name: 'get-contexts', description: 'List available contexts' }, { name: 'use-context', description: 'Switch active context' }] },
      { name: 'rollout', description: 'Manage deployment rollouts (status, history, restart, undo)' },
      { name: 'top', description: 'Display CPU and memory usage for nodes or pods' },
    ],
  },
  {
    command: 'helm',
    description: 'Kubernetes package manager (Helm charts)',
    subcommands: [
      { name: 'list', description: 'List deployed Helm releases' },
      { name: 'install', description: 'Install a chart release' },
      { name: 'upgrade', description: 'Upgrade an existing release (--install)' },
      { name: 'uninstall', description: 'Uninstall a release' },
      { name: 'repo', description: 'Add, list, or update chart repositories' },
      { name: 'template', description: 'Render chart templates locally without applying' },
    ],
  },
  {
    command: 'terraform',
    description: 'Infrastructure as Code provisioning CLI',
    subcommands: [
      { name: 'init', description: 'Initialize working directory and download providers' },
      { name: 'validate', description: 'Validate Terraform configuration syntax and types' },
      { name: 'plan', description: 'Preview infrastructure changes without applying' },
      { name: 'apply', description: 'Create or update real infrastructure' },
      { name: 'destroy', description: 'Destroy managed infrastructure (destructive)' },
      { name: 'fmt', description: 'Format .tf files canonically' },
      { name: 'output', description: 'Show output values from state' },
      { name: 'state', description: 'Inspect or modify Terraform state' },
    ],
  },
  {
    command: 'aws',
    description: 'Amazon Web Services unified CLI',
    subcommands: [
      { name: 'sts', description: 'Security Token Service (get-caller-identity)' },
      { name: 's3', description: 'Manage S3 buckets and objects (ls, cp, sync)' },
      { name: 'ec2', description: 'Manage EC2 instances and networking' },
      { name: 'eks', description: 'Manage EKS Kubernetes clusters' },
      { name: 'logs', description: 'Inspect CloudWatch Logs (tail)' },
      { name: 'configure', description: 'Inspect or set AWS CLI profiles' },
    ],
  },
  {
    command: 'az',
    description: 'Microsoft Azure CLI',
    subcommands: [
      { name: 'account', description: 'Manage Azure subscriptions (show, list, set)' },
      { name: 'login', description: 'Authenticate with Azure' },
      { name: 'group', description: 'Manage resource groups' },
      { name: 'aks', description: 'Manage Azure Kubernetes Service clusters' },
      { name: 'storage', description: 'Manage Azure Storage accounts and blobs' },
      { name: 'keyvault', description: 'Manage Azure Key Vault secrets & certs' },
    ],
  },
  {
    command: 'gcloud',
    description: 'Google Cloud SDK CLI',
    subcommands: [
      { name: 'auth', description: 'Manage authentication credentials (list, login)' },
      { name: 'config', description: 'View and edit gcloud properties (list, set project)' },
      { name: 'projects', description: 'List and manage GCP projects' },
      { name: 'compute', description: 'Manage Compute Engine VMs and networks' },
      { name: 'run', description: 'Deploy and inspect Cloud Run services' },
      { name: 'container', description: 'Manage GKE Kubernetes clusters' },
    ],
  },

  // =========================================================================
  // 9. DATABASES, MEDIA & SYSTEM SERVICES
  // =========================================================================
  {
    command: 'psql',
    description: 'PostgreSQL interactive SQL terminal client',
    flags: [
      { names: ['-h'], description: 'Database server host', takesValue: true },
      { names: ['-p'], description: 'Database server port (default 5432)', takesValue: true },
      { names: ['-U'], description: 'Database username', takesValue: true },
      { names: ['-d'], description: 'Target database name', takesValue: true },
      { names: ['-c'], description: 'Run a single SQL command and exit', takesValue: true },
      { names: ['-f'], description: 'Execute SQL statements from file', takesValue: true },
    ],
  },
  {
    command: 'sqlite3',
    description: 'SQLite embedded SQL database CLI',
    argGenerator: 'paths',
    flags: [
      { names: ['-readonly'], description: 'Open database in safe read-only mode' },
      { names: ['-header'], description: 'Show column headers in output' },
      { names: ['-column'], description: 'Format output in aligned columns' },
      { names: ['-json'], description: 'Output query rows as JSON' },
    ],
  },
  {
    command: 'redis-cli',
    description: 'Redis / Valkey in-memory data store CLI',
    flags: [
      { names: ['-h'], description: 'Server hostname', takesValue: true },
      { names: ['-p'], description: 'Server port (default 6379)', takesValue: true },
      { names: ['--scan'], description: 'Safely iterate keys without blocking server' },
      { names: ['--stat'], description: 'Live server memory & ops statistics' },
    ],
  },
  {
    command: 'ffmpeg',
    description: 'Cross-platform audio/video converter, trimmer, and inspector',
    argGenerator: 'paths',
    flags: [
      { names: ['-i'], description: 'Input media file path', takesValue: true },
      { names: ['-c:v'], description: 'Video codec (libx264, copy)', takesValue: true },
      { names: ['-c:a'], description: 'Audio codec (aac, copy)', takesValue: true },
      { names: ['-ss'], description: 'Start timestamp offset (HH:MM:SS)', takesValue: true },
      { names: ['-t'], description: 'Output clip duration', takesValue: true },
      { names: ['-y'], description: 'Overwrite output file without prompt' },
    ],
  },
  {
    command: 'systemctl',
    description: 'Control systemd system and service manager (Linux/WSL)',
    compatibleShells: ['bash', 'zsh', 'fish'],
    subcommands: [
      { name: 'status', description: 'Show runtime status and recent logs of a unit' },
      { name: 'start', description: 'Start a service unit' },
      { name: 'stop', description: 'Stop a service unit' },
      { name: 'restart', description: 'Restart a service unit' },
      { name: 'enable', description: 'Enable unit to start on boot' },
      { name: 'list-units', description: 'List active systemd units' },
    ],
  },
  {
    command: 'journalctl',
    description: 'Query and follow systemd journal logs (Linux/WSL)',
    compatibleShells: ['bash', 'zsh', 'fish'],
    flags: [
      { names: ['-u'], description: 'Filter logs by systemd unit name', takesValue: true },
      { names: ['-f', '--follow'], description: 'Follow new log entries live' },
      { names: ['-n'], description: 'Show most recent N lines', takesValue: true },
      { names: ['--since'], description: 'Show entries since time (e.g. "1 hour ago")', takesValue: true },
    ],
  },
  {
    command: 'tmux',
    description: 'Terminal multiplexer for persistent remote sessions (Unix/WSL)',
    compatibleShells: ['bash', 'zsh', 'fish'],
    subcommands: [
      { name: 'new', description: 'Create a new session (-s name)' },
      { name: 'ls', description: 'List active tmux sessions' },
      { name: 'attach', aliases: ['a'], description: 'Attach to an existing session (-t name)' },
      { name: 'kill-session', description: 'Terminate a named session (-t name)' },
    ],
  },
];
