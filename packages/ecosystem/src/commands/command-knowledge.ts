import type { RiskLevel } from '../execution/types.js';
import type { CommandExample, CommandLibraryCategory } from './command-intelligence.js';

export const CURATED_COMMAND_KNOWLEDGE: Record<
  string,
  { category: CommandLibraryCategory; examples: CommandExample[] }
> = {
  // --- GIT & GITHUB ---
  git: {
    category: 'git',
    examples: [
      { description: 'Compact working tree status with branch & ahead/behind info', command: 'git status -sb', shells: ['any'], riskLevel: 'safe' },
      { description: 'Create and switch to a new feature branch', command: 'git switch -c feature/my-change', shells: ['any'], riskLevel: 'caution' },
      { description: 'Stage specific hunks interactively before committing', command: 'git add -p', shells: ['any'], riskLevel: 'caution' },
      { description: 'Inspect staged diff summary before commit', command: 'git diff --staged --stat', shells: ['any'], riskLevel: 'safe' },
      { description: 'Commit with GPG/SSH cryptographic signature', command: 'git commit -S -m "feat: add feature"', shells: ['any'], riskLevel: 'caution' },
      { description: 'Compact commit graph for recent 20 commits', command: 'git log --oneline --graph --decorate -n 20', shells: ['any'], riskLevel: 'safe' },
      { description: 'Fetch all remotes and prune deleted tracking branches', command: 'git fetch --all --prune', shells: ['any'], riskLevel: 'safe' },
      { description: 'Save uncommitted changes temporarily with a label', command: 'git stash push -m "wip"', shells: ['any'], riskLevel: 'caution' },
      { description: 'List all linked Git worktrees', command: 'git worktree list', shells: ['any'], riskLevel: 'safe' },
      { description: 'Safer force push verifying remote tip has not moved', command: 'git push --force-with-lease', shells: ['any'], riskLevel: 'destructive' },
      { description: 'Discard all uncommitted tracked changes (destructive)', command: 'git reset --hard HEAD', shells: ['any'], riskLevel: 'destructive' },
    ],
  },
  gh: {
    category: 'git',
    examples: [
      { description: 'List open pull requests in current repo', command: 'gh pr list', shells: ['any'], riskLevel: 'safe' },
      { description: 'Inspect CI check statuses on current branch PR', command: 'gh pr checks', shells: ['any'], riskLevel: 'safe' },
      { description: 'Check out a pull request branch locally by number', command: 'gh pr checkout 42', shells: ['any'], riskLevel: 'caution' },
      { description: 'Watch latest GitHub Actions workflow run live', command: 'gh run watch', shells: ['any'], riskLevel: 'safe' },
      { description: 'List recent 10 CI workflow runs', command: 'gh run list --limit 10', shells: ['any'], riskLevel: 'safe' },
    ],
  },

  // --- PACKAGES & JS/TS ---
  pnpm: {
    category: 'packages',
    examples: [
      { description: 'Install workspace dependencies using frozen lockfile', command: 'pnpm install --frozen-lockfile', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run a script in a specific workspace package', command: 'pnpm --filter @termi/desktop build', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run typecheck recursively across all workspace packages', command: 'pnpm -r typecheck', shells: ['any'], riskLevel: 'safe' },
      { description: 'Audit production runtime dependencies for vulnerabilities', command: 'pnpm audit --prod', shells: ['any'], riskLevel: 'safe' },
      { description: 'Check outdated packages across workspace', command: 'pnpm outdated -r', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  npm: {
    category: 'packages',
    examples: [
      { description: 'Clean reproducible install from package-lock.json', command: 'npm ci', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run production security audit', command: 'npm audit --omit=dev', shells: ['any'], riskLevel: 'safe' },
      { description: 'Inspect registry versions and dist-tags of a package', command: 'npm view zod dist-tags', shells: ['any'], riskLevel: 'safe' },
      { description: 'List top-level installed packages', command: 'npm ls --depth=0', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  yarn: {
    category: 'packages',
    examples: [
      { description: 'Install dependencies strictly from yarn.lock', command: 'yarn install --immutable', shells: ['any'], riskLevel: 'caution' },
      { description: 'Explain why a transitive package is installed', command: 'yarn why lodash', shells: ['any'], riskLevel: 'safe' },
      { description: 'Add a devDependency with exact version', command: 'yarn add -DE vitest', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  bun: {
    category: 'packages',
    examples: [
      { description: 'Run a TypeScript file directly without compilation', command: 'bun run src/index.ts', shells: ['any'], riskLevel: 'safe' },
      { description: 'Install dependencies with frozen lockfile', command: 'bun install --frozen-lockfile', shells: ['any'], riskLevel: 'caution' },
      { description: 'Execute tests using Bun built-in test runner', command: 'bun test', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  npx: {
    category: 'packages',
    examples: [
      { description: 'Run local workspace binary without downloading from npm', command: 'npx --no-install tsc --noEmit', shells: ['any'], riskLevel: 'safe' },
      { description: 'Execute a one-off CLI generator', command: 'npx create-vite@latest my-app', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  corepack: {
    category: 'packages',
    examples: [
      { description: 'Run workspace-pinned pnpm version via Corepack', command: 'corepack pnpm install', shells: ['any'], riskLevel: 'caution' },
      { description: 'Enable Corepack package manager shims', command: 'corepack enable', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  winget: {
    category: 'packages',
    examples: [
      { description: 'Search WinGet repository for a tool', command: 'winget search ripgrep', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Show detailed metadata & publisher before installing', command: 'winget show --id BurntSushi.ripgrep.MSVC --exact', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'List installed apps with available upgrades', command: 'winget upgrade', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Install a package by exact ID', command: 'winget install --id BurntSushi.ripgrep.MSVC --exact', shells: ['pwsh', 'cmd'], riskLevel: 'caution' },
      { description: 'Export installed WinGet apps to JSON manifest', command: 'winget export -o winget-packages.json', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
    ],
  },
  scoop: {
    category: 'packages',
    examples: [
      { description: 'List installed Scoop developer apps', command: 'scoop list', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Check outdated Scoop apps', command: 'scoop status', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Install a CLI tool in user scope without UAC', command: 'scoop install jq fd ripgrep', shells: ['pwsh', 'cmd'], riskLevel: 'caution' },
    ],
  },
  choco: {
    category: 'packages',
    examples: [
      { description: 'List locally installed Chocolatey packages', command: 'choco list --local-only', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Check outdated Chocolatey packages', command: 'choco outdated', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
    ],
  },
  mise: {
    category: 'packages',
    examples: [
      { description: 'List installed and active polyglot runtimes', command: 'mise ls', shells: ['any'], riskLevel: 'safe' },
      { description: 'Pin Node.js 22 for current project in mise.toml', command: 'mise use node@22', shells: ['any'], riskLevel: 'caution' },
      { description: 'Diagnose mise shims and PATH setup', command: 'mise doctor', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  brew: {
    category: 'packages',
    examples: [
      { description: 'List installed Homebrew formulae with versions', command: 'brew list --versions', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'Check Homebrew health and symlinks', command: 'brew doctor', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'Update formulae and upgrade installed packages', command: 'brew update && brew upgrade', shells: ['bash', 'zsh'], riskLevel: 'caution' },
    ],
  },
  apt: {
    category: 'packages',
    examples: [
      { description: 'List upgradable APT packages', command: 'apt list --upgradable', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'Search Ubuntu/Debian packages', command: 'apt search ripgrep', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'Update package index (requires sudo)', command: 'sudo apt update', shells: ['bash', 'zsh'], riskLevel: 'caution' },
    ],
  },

  // --- PYTHON ---
  python: {
    category: 'python',
    examples: [
      { description: 'Create an isolated local virtual environment (.venv)', command: 'python -m venv .venv', shells: ['any'], riskLevel: 'caution' },
      { description: 'Start a quick local static HTTP file server on port 8000', command: 'python -m http.server 8000 --bind 127.0.0.1', shells: ['any'], riskLevel: 'safe' },
      { description: 'Pretty-print and validate a JSON file', command: 'python -m json.tool package.json', shells: ['any'], riskLevel: 'safe' },
      { description: 'Check Python interpreter version', command: 'python --version', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  pip: {
    category: 'python',
    examples: [
      { description: 'Install dependencies from requirements.txt', command: 'pip install -r requirements.txt', shells: ['any'], riskLevel: 'caution' },
      { description: 'Install current project in editable dev mode', command: 'pip install -e .', shells: ['any'], riskLevel: 'caution' },
      { description: 'Check installed packages for dependency conflicts', command: 'pip check', shells: ['any'], riskLevel: 'safe' },
      { description: 'List outdated packages in active venv', command: 'pip list --outdated', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  uv: {
    category: 'python',
    examples: [
      { description: 'Sync Python virtual environment strictly from uv.lock', command: 'uv sync --frozen', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run pytest inside managed project environment', command: 'uv run pytest -v', shells: ['any'], riskLevel: 'safe' },
      { description: 'Add a dev dependency to pyproject.toml', command: 'uv add --dev ruff pytest', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run a CLI tool ephemerally without global install', command: 'uvx ruff check .', shells: ['any'], riskLevel: 'safe' },
      { description: 'List installed Python runtimes', command: 'uv python list', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  pytest: {
    category: 'python',
    examples: [
      { description: 'Run tests verbosely and stop on first failure', command: 'pytest -v -x', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run only tests matching keyword expression', command: 'pytest -k "auth and not slow"', shells: ['any'], riskLevel: 'safe' },
      { description: 'Re-run only previously failed tests', command: 'pytest --lf -s', shells: ['any'], riskLevel: 'safe' },
    ],
  },

  // --- LANGUAGES & BUILD SYSTEMS ---
  node: {
    category: 'languages',
    examples: [
      { description: 'Run built-in Node.js test runner', command: 'node --test', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run a script with automatic restart on file edits', command: 'node --watch server.mjs', shells: ['any'], riskLevel: 'safe' },
      { description: 'Evaluate an inline JavaScript expression', command: 'node -e "console.log(process.versions)"', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  tsc: {
    category: 'languages',
    examples: [
      { description: 'Run TypeScript typecheck without emitting files', command: 'tsc --noEmit', shells: ['any'], riskLevel: 'safe' },
      { description: 'Watch and typecheck project incrementally', command: 'tsc -p tsconfig.json --noEmit --watch', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  tsx: {
    category: 'languages',
    examples: [
      { description: 'Execute a TypeScript script directly', command: 'tsx src/script.ts', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run TypeScript file in watch mode', command: 'tsx watch src/index.ts', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  cargo: {
    category: 'languages',
    examples: [
      { description: 'Fast borrow/type check without codegen', command: 'cargo check --workspace', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run all tests showing stdout output', command: 'cargo test -- --nocapture', shells: ['any'], riskLevel: 'safe' },
      { description: 'Build optimized release binary', command: 'cargo build --release', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run Clippy lint checks with strict warnings', command: 'cargo clippy --all-targets -- -D warnings', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  rustup: {
    category: 'languages',
    examples: [
      { description: 'Show active and installed Rust toolchains', command: 'rustup show', shells: ['any'], riskLevel: 'safe' },
      { description: 'Add WebAssembly compilation target', command: 'rustup target add wasm32-unknown-unknown', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  go: {
    category: 'languages',
    examples: [
      { description: 'Run all package tests with race detector & coverage', command: 'go test -race -cover ./...', shells: ['any'], riskLevel: 'safe' },
      { description: 'Synchronize go.mod and go.sum dependencies', command: 'go mod tidy', shells: ['any'], riskLevel: 'caution' },
      { description: 'Run static analyzer across all packages', command: 'go vet ./...', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  dotnet: {
    category: 'languages',
    examples: [
      { description: 'Show installed .NET SDKs, runtimes, and environment', command: 'dotnet --info', shells: ['any'], riskLevel: 'safe' },
      { description: 'Build solution in Release configuration', command: 'dotnet build -c Release', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run filtered unit tests', command: 'dotnet test --filter "FullyQualifiedName~Auth"', shells: ['any'], riskLevel: 'safe' },
      { description: 'Watch and hot-reload ASP.NET/console project', command: 'dotnet watch run', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  java: {
    category: 'languages',
    examples: [
      { description: 'Print installed JDK version', command: 'java --version', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run a JAR application with 1 GB max heap', command: 'java -Xmx1g -jar app.jar', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  mvn: {
    category: 'languages',
    examples: [
      { description: 'Clean build and run tests', command: 'mvn clean verify', shells: ['any'], riskLevel: 'safe' },
      { description: 'Package JAR skipping test execution', command: 'mvn package -DskipTests', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  gradle: {
    category: 'languages',
    examples: [
      { description: 'Build and run project tests', command: 'gradle build', shells: ['any'], riskLevel: 'safe' },
      { description: 'Inspect dependency tree', command: 'gradle dependencies', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  cmake: {
    category: 'languages',
    examples: [
      { description: 'Configure C/C++ build tree into ./build', command: 'cmake -S . -B build', shells: ['any'], riskLevel: 'safe' },
      { description: 'Build Release target using parallel jobs', command: 'cmake --build build --config Release --parallel', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  gcc: {
    category: 'languages',
    examples: [
      { description: 'Compile C source with warnings and debug info', command: 'gcc -Wall -Wextra -g main.c -o app', shells: ['any'], riskLevel: 'safe' },
      { description: 'Compile C++20 optimized binary', command: 'g++ -std=c++20 -O2 -Wall main.cpp -o app', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  make: {
    category: 'languages',
    examples: [
      { description: 'Preview build steps without executing (dry run)', command: 'make -n', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run parallel build using 8 jobs', command: 'make -j8', shells: ['any'], riskLevel: 'safe' },
    ],
  },

  // --- CONTAINERS & CLOUD ---
  docker: {
    category: 'containers',
    examples: [
      { description: 'List all running and stopped containers', command: 'docker ps -a', shells: ['any'], riskLevel: 'safe' },
      { description: 'Start compose stack in detached mode rebuilding images', command: 'docker compose up -d --build', shells: ['any'], riskLevel: 'caution' },
      { description: 'Follow recent 100 log lines of a container', command: 'docker logs -f --tail 100 <container>', shells: ['any'], riskLevel: 'safe' },
      { description: 'Open an interactive shell inside a running container', command: 'docker exec -it <container> /bin/sh', shells: ['any'], riskLevel: 'caution' },
      { description: 'Inspect Docker disk usage by images, containers & volumes', command: 'docker system df', shells: ['any'], riskLevel: 'safe' },
      { description: 'Prune unused Docker containers, networks & dangling images (destructive)', command: 'docker system prune', shells: ['any'], riskLevel: 'destructive' },
    ],
  },
  kubectl: {
    category: 'containers',
    examples: [
      { description: 'List pods across all namespaces with node/IP info', command: 'kubectl get pods -A -o wide', shells: ['any'], riskLevel: 'safe' },
      { description: 'Stream container logs from a pod', command: 'kubectl logs -f --tail=100 -n default <pod>', shells: ['any'], riskLevel: 'safe' },
      { description: 'List kubeconfig contexts', command: 'kubectl config get-contexts', shells: ['any'], riskLevel: 'safe' },
      { description: 'Forward local port 8080 to service port 80', command: 'kubectl port-forward svc/<service> 8080:80', shells: ['any'], riskLevel: 'safe' },
      { description: 'Inspect pod events and crash reasons', command: 'kubectl describe pod <pod>', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  helm: {
    category: 'containers',
    examples: [
      { description: 'List deployed Helm releases across all namespaces', command: 'helm list -A', shells: ['any'], riskLevel: 'safe' },
      { description: 'Render Helm chart manifests locally without applying', command: 'helm template my-release ./chart', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  terraform: {
    category: 'cloud',
    examples: [
      { description: 'Initialize providers and validate syntax', command: 'terraform init && terraform validate', shells: ['any'], riskLevel: 'safe' },
      { description: 'Preview infrastructure diff without modifying resources', command: 'terraform plan', shells: ['any'], riskLevel: 'safe' },
      { description: 'Format all .tf files recursively', command: 'terraform fmt -recursive', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  aws: {
    category: 'cloud',
    examples: [
      { description: 'Verify active AWS IAM identity and account ID', command: 'aws sts get-caller-identity', shells: ['any'], riskLevel: 'safe' },
      { description: 'List S3 buckets', command: 'aws s3 ls', shells: ['any'], riskLevel: 'safe' },
      { description: 'Tail a CloudWatch log group live', command: 'aws logs tail /aws/lambda/<fn> --follow', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  az: {
    category: 'cloud',
    examples: [
      { description: 'Show currently active Azure subscription', command: 'az account show -o table', shells: ['any'], riskLevel: 'safe' },
      { description: 'List resource groups in table format', command: 'az group list -o table', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  gcloud: {
    category: 'cloud',
    examples: [
      { description: 'List active gcloud account and project configuration', command: 'gcloud config list', shells: ['any'], riskLevel: 'safe' },
      { description: 'List accessible GCP projects', command: 'gcloud projects list', shells: ['any'], riskLevel: 'safe' },
    ],
  },

  // --- POWERSHELL ---
  'Get-ChildItem': {
    category: 'powershell',
    examples: [
      { description: 'List all files including hidden & system items', command: 'Get-ChildItem -Force', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Find TypeScript files recursively up to depth 3', command: 'Get-ChildItem -Recurse -Depth 3 -Filter *.ts', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'List largest 10 files in current directory tree', command: 'Get-ChildItem -Recurse -File | Sort-Object Length -Descending | Select-Object -First 10 Name, Length', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Get-Content': {
    category: 'powershell',
    examples: [
      { description: 'Follow log file updates live (tail -f equivalent)', command: 'Get-Content app.log -Tail 30 -Wait', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Read entire UTF-8 file as a single string', command: 'Get-Content -Raw -Encoding utf8 package.json', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Select-String': {
    category: 'powershell',
    examples: [
      { description: 'Search literal text in source files with 2 lines context', command: 'Select-String -SimpleMatch -Pattern "TODO" -Path src\\*.ts -Context 2', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Search recursively across project files', command: 'Get-ChildItem -Recurse -Include *.ts,*.tsx | Select-String -Pattern "createSession"', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Get-Process': {
    category: 'powershell',
    examples: [
      { description: 'Top 10 processes by working-set memory', command: 'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 Name, Id, @{N="MB";E={[math]::Round($_.WS/1MB,1)}}', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Find all running Node.js processes', command: 'Get-Process -Name node -ErrorAction SilentlyContinue', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Stop-Process': {
    category: 'powershell',
    examples: [
      { description: 'Preview stopping a PID without executing (-WhatIf)', command: 'Stop-Process -Id 12345 -WhatIf', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Force-stop a stuck process by PID', command: 'Stop-Process -Id 12345 -Force', shells: ['pwsh'], riskLevel: 'destructive' },
    ],
  },
  'Get-NetTCPConnection': {
    category: 'powershell',
    examples: [
      { description: 'List all listening TCP ports with owning process ID', command: 'Get-NetTCPConnection -State Listen | Select-Object LocalAddress, LocalPort, OwningProcess | Sort-Object LocalPort', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Find which process owns port 5173', command: 'Get-NetTCPConnection -LocalPort 5173 | Select-Object LocalPort, State, OwningProcess', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Get-FileHash': {
    category: 'powershell',
    examples: [
      { description: 'Compute SHA-256 checksum of a release binary', command: 'Get-FileHash -Algorithm SHA256 .\\release\\Termi.exe', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Compute SHA-512 checksum of a file', command: 'Get-FileHash -Algorithm SHA512 .\\archive.zip', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Compress-Archive': {
    category: 'archive',
    examples: [
      { description: 'Zip a folder cleanly into archive.zip', command: 'Compress-Archive -Path .\\dist\\* -DestinationPath .\\dist.zip -Force', shells: ['pwsh'], riskLevel: 'caution' },
    ],
  },
  'Expand-Archive': {
    category: 'archive',
    examples: [
      { description: 'Extract a zip archive into ./extracted', command: 'Expand-Archive -Path .\\dist.zip -DestinationPath .\\extracted -Force', shells: ['pwsh'], riskLevel: 'caution' },
    ],
  },
  'Invoke-RestMethod': {
    category: 'network',
    examples: [
      { description: 'Send GET request and parse JSON response automatically', command: 'Invoke-RestMethod -Uri "https://api.github.com/zen"', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'POST JSON payload to local API server', command: 'Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3000/api" -ContentType "application/json" -Body \'{"ping":true}\'', shells: ['pwsh'], riskLevel: 'caution' },
    ],
  },
  'Get-Service': {
    category: 'powershell',
    examples: [
      { description: 'Check Windows OpenSSH Authentication Agent service status', command: 'Get-Service ssh-agent', shells: ['pwsh'], riskLevel: 'safe' },
    ],
  },
  'Remove-Item': {
    category: 'powershell',
    examples: [
      { description: 'Preview recursive delete safely with -WhatIf', command: 'Remove-Item -Recurse -WhatIf .\\dist', shells: ['pwsh'], riskLevel: 'safe' },
      { description: 'Delete directory recursively (destructive)', command: 'Remove-Item -Recurse -Force .\\dist', shells: ['pwsh'], riskLevel: 'destructive' },
    ],
  },

  // --- WINDOWS DIAGNOSTICS & WSL ---
  wsl: {
    category: 'windows',
    examples: [
      { description: 'List installed WSL distributions with state and version', command: 'wsl -l -v', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Check WSL kernel version and status', command: 'wsl --status', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Run a single command inside Ubuntu WSL distro', command: 'wsl -d Ubuntu -- ls -la', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Shut down all running WSL VMs to reclaim RAM', command: 'wsl --shutdown', shells: ['pwsh', 'cmd'], riskLevel: 'caution' },
    ],
  },
  robocopy: {
    category: 'windows',
    examples: [
      { description: 'Dry-run directory copy preview (/L) excluding node_modules', command: 'robocopy .\\src .\\backup /E /XD node_modules .git /L', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Fast multi-threaded copy of folders', command: 'robocopy .\\src .\\backup /E /MT:8 /XD node_modules', shells: ['pwsh', 'cmd'], riskLevel: 'caution' },
    ],
  },
  netstat: {
    category: 'network',
    examples: [
      { description: 'List all listening TCP ports and owning PIDs (Windows)', command: 'netstat -ano -p TCP | findstr LISTENING', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
    ],
  },
  tasklist: {
    category: 'windows',
    examples: [
      { description: 'List all running node.exe processes', command: 'tasklist /FI "IMAGENAME eq node.exe"', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
    ],
  },
  taskkill: {
    category: 'windows',
    examples: [
      { description: 'Force-kill a process and its entire child tree by PID', command: 'taskkill /PID 12345 /T /F', shells: ['pwsh', 'cmd'], riskLevel: 'destructive' },
    ],
  },
  ipconfig: {
    category: 'network',
    examples: [
      { description: 'Display full network adapter, IP, and DNS details', command: 'ipconfig /all', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Clear stale Windows DNS cache', command: 'ipconfig /flushdns', shells: ['pwsh', 'cmd'], riskLevel: 'caution' },
    ],
  },
  ping: {
    category: 'network',
    examples: [
      { description: 'Test latency with 4 pings on Windows', command: 'ping -n 4 1.1.1.1', shells: ['pwsh', 'cmd'], riskLevel: 'safe' },
      { description: 'Test latency with 4 pings on Unix/WSL', command: 'ping -c 4 1.1.1.1', shells: ['bash', 'zsh'], riskLevel: 'safe' },
    ],
  },
  nslookup: {
    category: 'network',
    examples: [
      { description: 'Query DNS A/AAAA records for a domain', command: 'nslookup github.com', shells: ['any'], riskLevel: 'safe' },
      { description: 'Query TXT records (SPF/DKIM/verification)', command: 'nslookup -type=TXT github.com', shells: ['any'], riskLevel: 'safe' },
    ],
  },

  // --- FILESYSTEM, SEARCH, TEXT & ARCHIVES ---
  rg: {
    category: 'filesystem',
    examples: [
      { description: 'Fast case-insensitive recursive search', command: 'rg -i "pattern" src/', shells: ['any'], riskLevel: 'safe' },
      { description: 'Search only inside TypeScript files with line numbers', command: 'rg -n -g "*.ts" "export class"', shells: ['any'], riskLevel: 'safe' },
      { description: 'List all non-ignored files in repository', command: 'rg --files', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  fd: {
    category: 'filesystem',
    examples: [
      { description: 'Find all TypeScript files respecting .gitignore', command: 'fd -e ts -e tsx', shells: ['any'], riskLevel: 'safe' },
      { description: 'Find all directories named dist including hidden ones', command: 'fd -H -t d "^dist$"', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  find: {
    category: 'filesystem',
    examples: [
      { description: 'Find files modified in the last 24 hours', command: 'find . -type f -mtime -1', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'Find all JSON files up to depth 3', command: 'find . -maxdepth 3 -name "*.json"', shells: ['bash', 'zsh'], riskLevel: 'safe' },
    ],
  },
  grep: {
    category: 'filesystem',
    examples: [
      { description: 'Recursive case-insensitive search with line numbers', command: 'grep -rn -i "error" src/', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'List only file paths containing a match', command: 'grep -rl "TODO" src/', shells: ['bash', 'zsh'], riskLevel: 'safe' },
    ],
  },
  jq: {
    category: 'filesystem',
    examples: [
      { description: 'Pretty-print and inspect keys of package.json', command: 'jq "keys" package.json', shells: ['any'], riskLevel: 'safe' },
      { description: 'Extract raw script names from package.json', command: 'jq -r ".scripts | keys[]" package.json', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  tar: {
    category: 'archive',
    examples: [
      { description: 'Create a gzip-compressed tar archive', command: 'tar -czvf backup.tar.gz src/', shells: ['any'], riskLevel: 'caution' },
      { description: 'List archive contents safely without extracting', command: 'tar -tzf backup.tar.gz', shells: ['any'], riskLevel: 'safe' },
      { description: 'Extract archive into a specific target folder', command: 'tar -xzf backup.tar.gz -C ./out', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  '7z': {
    category: 'archive',
    examples: [
      { description: 'List files inside a .7z or .zip archive', command: '7z l archive.7z', shells: ['any'], riskLevel: 'safe' },
      { description: 'Test archive integrity without extracting', command: '7z t archive.7z', shells: ['any'], riskLevel: 'safe' },
      { description: 'Extract archive preserving folder paths', command: '7z x archive.7z -o./extracted', shells: ['any'], riskLevel: 'caution' },
    ],
  },

  // --- NETWORKING & SECURITY / CRYPTO ---
  curl: {
    category: 'network',
    examples: [
      { description: 'Fetch HTTP response headers only', command: 'curl -I https://example.com', shells: ['any'], riskLevel: 'safe' },
      { description: 'Follow redirects silently and inspect HTTP status code', command: 'curl -sL -o /dev/null -w "%{http_code}\\n" https://example.com', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'Send JSON POST request with explicit header', command: 'curl -X POST -H "Content-Type: application/json" -d \'{"ok":true}\' http://127.0.0.1:3000/api', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  ssh: {
    category: 'security',
    examples: [
      { description: 'Verify GitHub SSH key authentication without shell access', command: 'ssh -T git@github.com', shells: ['any'], riskLevel: 'safe' },
      { description: 'Forward remote database port 5432 to local 15432 safely', command: 'ssh -N -L 15432:127.0.0.1:5432 user@server', shells: ['any'], riskLevel: 'safe' },
      { description: 'Diagnose SSH handshake and offered keys verbosely', command: 'ssh -vvv -T git@github.com', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  scp: {
    category: 'network',
    examples: [
      { description: 'Copy a local file to a remote SSH host', command: 'scp ./artifact.zip user@host:/tmp/', shells: ['any'], riskLevel: 'caution' },
      { description: 'Download a directory recursively from remote host', command: 'scp -r user@host:/var/log/app ./logs/', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  rsync: {
    category: 'network',
    examples: [
      { description: 'Dry-run incremental directory sync with progress', command: 'rsync -avz --dry-run --progress ./dist/ user@host:/var/www/', shells: ['bash', 'zsh'], riskLevel: 'safe' },
    ],
  },
  'ssh-keygen': {
    category: 'security',
    examples: [
      { description: 'Generate modern Ed25519 SSH keypair (passphrase prompted interactively)', command: 'ssh-keygen -t ed25519 -C "dev@example.com"', shells: ['any'], riskLevel: 'caution' },
      { description: 'Display SHA-256 fingerprint of a public key', command: 'ssh-keygen -lf ~/.ssh/id_ed25519.pub', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  'ssh-add': {
    category: 'security',
    examples: [
      { description: 'List fingerprints of keys currently loaded in ssh-agent', command: 'ssh-add -l', shells: ['any'], riskLevel: 'safe' },
      { description: 'Unload all keys from ssh-agent', command: 'ssh-add -D', shells: ['any'], riskLevel: 'caution' },
    ],
  },
  gpg: {
    category: 'security',
    examples: [
      { description: 'List secret signing keys with full 40-hex fingerprints', command: 'gpg --list-secret-keys --keyid-format=long --fingerprint', shells: ['any'], riskLevel: 'safe' },
      { description: 'Export ASCII-armored PUBLIC key only (safe to share)', command: 'gpg --armor --export <FINGERPRINT>', shells: ['any'], riskLevel: 'safe' },
      { description: 'Verify a detached cryptographic signature file', command: 'gpg --verify release.tar.gz.asc release.tar.gz', shells: ['any'], riskLevel: 'safe' },
      { description: 'Inspect connected YubiKey / OpenPGP smartcard', command: 'gpg --card-status', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  openssl: {
    category: 'security',
    examples: [
      { description: 'Inspect remote HTTPS TLS certificate & expiry date', command: 'openssl s_client -connect github.com:443 -servername github.com', shells: ['any'], riskLevel: 'safe' },
      { description: 'Generate 32 random hex bytes (CSPRNG)', command: 'openssl rand -hex 32', shells: ['any'], riskLevel: 'safe' },
      { description: 'Inspect local X.509 certificate details', command: 'openssl x509 -in cert.pem -text -noout', shells: ['any'], riskLevel: 'safe' },
    ],
  },

  // --- DATABASES & SYSTEM ---
  psql: {
    category: 'database',
    examples: [
      { description: 'Connect to local PostgreSQL database', command: 'psql -h 127.0.0.1 -p 5432 -U postgres -d mydb', shells: ['any'], riskLevel: 'safe' },
      { description: 'Run a single read-only SQL query and exit', command: 'psql -h 127.0.0.1 -U postgres -d mydb -c "SELECT version();"', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  sqlite3: {
    category: 'database',
    examples: [
      { description: 'Inspect tables in SQLite DB safely in read-only mode', command: 'sqlite3 -readonly app.db ".tables"', shells: ['any'], riskLevel: 'safe' },
      { description: 'Query rows formatted as JSON', command: 'sqlite3 -readonly -json app.db "SELECT * FROM migrations LIMIT 10;"', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  'redis-cli': {
    category: 'database',
    examples: [
      { description: 'Ping local Redis server', command: 'redis-cli ping', shells: ['any'], riskLevel: 'safe' },
      { description: 'Stream live memory & ops statistics', command: 'redis-cli --stat', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  ffmpeg: {
    category: 'system',
    examples: [
      { description: 'Losslessly trim a 10-second clip without re-encoding', command: 'ffmpeg -ss 00:00:15 -i input.mp4 -t 10 -c copy clip.mp4', shells: ['any'], riskLevel: 'safe' },
      { description: 'Convert video to H.264 MP4 with AAC audio', command: 'ffmpeg -i input.mov -c:v libx264 -crf 23 -c:a aac output.mp4', shells: ['any'], riskLevel: 'safe' },
    ],
  },
  systemctl: {
    category: 'system',
    examples: [
      { description: 'Inspect status and latest logs of a Linux service', command: 'systemctl status ssh --no-pager', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'List failed systemd units', command: 'systemctl --failed', shells: ['bash', 'zsh'], riskLevel: 'safe' },
    ],
  },
  journalctl: {
    category: 'system',
    examples: [
      { description: 'Follow logs for a systemd unit live', command: 'journalctl -u docker -f -n 50', shells: ['bash', 'zsh'], riskLevel: 'safe' },
    ],
  },
  tmux: {
    category: 'system',
    examples: [
      { description: 'Start a new named tmux session', command: 'tmux new -s dev', shells: ['bash', 'zsh'], riskLevel: 'safe' },
      { description: 'Reattach to an existing session', command: 'tmux attach -t dev', shells: ['bash', 'zsh'], riskLevel: 'safe' },
    ],
  },
};

export interface TranslationRule {
  pattern: RegExp;
  pwsh: (m: RegExpMatchArray) => string;
  bash: (m: RegExpMatchArray) => string;
  cmd: (m: RegExpMatchArray) => string;
  note: string;
}

export const SHELL_TRANSLATION_RULES: TranslationRule[] = [
  {
    pattern: /^(?:ls\s+-la|ls\s+-al|Get-ChildItem\s+-Force|dir\s+\/a)$/i,
    pwsh: () => 'Get-ChildItem -Force',
    bash: () => 'ls -la',
    cmd: () => 'dir /a',
    note: 'Output format differs: PowerShell emits FileInfo objects, Bash prints POSIX columns, CMD prints DOS listings.',
  },
  {
    pattern: /^(?:head\s+-n\s*(\d+)\s+(.+)|Get-Content\s+(.+)\s+-(?:TotalCount|Head)\s+(\d+))$/i,
    pwsh: (m) => `Get-Content ${m[2] || m[3]} -TotalCount ${m[1] || m[4]}`,
    bash: (m) => `head -n ${m[1] || m[4]} ${m[2] || m[3]}`,
    cmd: (m) => `powershell -NoProfile -Command "Get-Content ${m[2] || m[3]} -TotalCount ${m[1] || m[4]}"`,
    note: 'CMD has no native `head` utility; PowerShell -TotalCount reads N lines cleanly.',
  },
  {
    pattern: /^(?:tail\s+-n\s*(\d+)\s+(.+)|Get-Content\s+(.+)\s+-Tail\s+(\d+))$/i,
    pwsh: (m) => `Get-Content ${m[2] || m[3]} -Tail ${m[1] || m[4]}`,
    bash: (m) => `tail -n ${m[1] || m[4]} ${m[2] || m[3]}`,
    cmd: (m) => `powershell -NoProfile -Command "Get-Content ${m[2] || m[3]} -Tail ${m[1] || m[4]}"`,
    note: 'CMD has no native `tail` utility.',
  },
  {
    pattern: /^(?:tail\s+-f\s+(.+)|Get-Content\s+(.+)\s+-Wait(?:\s+-Tail\s+\d+)?)$/i,
    pwsh: (m) => `Get-Content ${m[1] || m[2]} -Wait -Tail 20`,
    bash: (m) => `tail -f ${m[1] || m[2]}`,
    cmd: (m) => `powershell -NoProfile -Command "Get-Content ${m[1] || m[2]} -Wait -Tail 20"`,
    note: 'CMD has no native log-follow command; PowerShell -Wait polls file growth differently from POSIX inotify tail -f.',
  },
  {
    pattern: /^(?:cat|Get-Content|type)\s+(.+)$/i,
    pwsh: (m) => `Get-Content ${m[1]}`,
    bash: (m) => `cat ${m[1]}`,
    cmd: (m) => `type ${m[1]}`,
    note: 'PowerShell Get-Content emits line-by-line string arrays unless -Raw is passed; Bash cat streams raw bytes.',
  },
  {
    pattern: /^(?:which|where|Get-Command)\s+([^\s]+)$/i,
    pwsh: (m) => `Get-Command ${m[1]}`,
    bash: (m) => `command -v ${m[1]}`,
    cmd: (m) => `where ${m[1]}`,
    note: 'Get-Command also resolves PowerShell cmdlets and aliases, while `where` and `command -v` locate PATH binaries/builtins.',
  },
  {
    pattern: /^(?:export\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)|\$env:([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)|set\s+([A-Za-z_][A-Za-z0-9_]*)=(.*))$/i,
    pwsh: (m) => {
      const k = m[1] || m[3] || m[5];
      const v = (m[2] ?? m[4] ?? m[6] ?? '').replace(/^["']|["']$/g, '');
      return `$env:${k} = '${v}'`;
    },
    bash: (m) => {
      const k = m[1] || m[3] || m[5];
      const v = (m[2] ?? m[4] ?? m[6] ?? '').replace(/^["']|["']$/g, '');
      return `export ${k}='${v}'`;
    },
    cmd: (m) => {
      const k = m[1] || m[3] || m[5];
      const v = (m[2] ?? m[4] ?? m[6] ?? '').replace(/^["']|["']$/g, '');
      return `set ${k}=${v}`;
    },
    note: 'Session-scoped environment assignment only; quoting rules and child-process export semantics differ across shells.',
  },
  {
    pattern: /^(?:env|printenv|Get-ChildItem\s+Env:|set)$/i,
    pwsh: () => 'Get-ChildItem Env:',
    bash: () => 'env',
    cmd: () => 'set',
    note: 'Displays current session environment variables (avoid logging secret values).',
  },
  {
    pattern: /^(?:pwd|Get-Location|cd)$/i,
    pwsh: () => 'Get-Location',
    bash: () => 'pwd',
    cmd: () => 'cd',
    note: 'CMD `cd` with no arguments prints the current working directory; Bash `cd` with no arguments jumps to $HOME.',
  },
  {
    pattern: /^(?:clear|cls|Clear-Host)$/i,
    pwsh: () => 'Clear-Host',
    bash: () => 'clear',
    cmd: () => 'cls',
    note: 'Clears visible viewport; scrollback clearing depends on terminal/shell configuration.',
  },
  {
    pattern: /^(?:touch\s+(.+)|New-Item\s+-ItemType\s+File\s+(.+))$/i,
    pwsh: (m) => `New-Item -ItemType File -Path ${m[1] || m[2]} -Force`,
    bash: (m) => `touch ${m[1] || m[2]}`,
    cmd: (m) => `type nul > ${m[1] || m[2]}`,
    note: 'Bash `touch` updates timestamps without truncating existing files, whereas PowerShell `New-Item -Force` and CMD `type nul >` overwrite existing files!',
  },
  {
    pattern: /^(?:mkdir\s+-p\s+(.+)|New-Item\s+-ItemType\s+Directory\s+-Force\s+(?:-Path\s+)?(.+))$/i,
    pwsh: (m) => `New-Item -ItemType Directory -Force -Path ${m[1] || m[2]}`,
    bash: (m) => `mkdir -p ${m[1] || m[2]}`,
    cmd: (m) => `mkdir ${m[1] || m[2]}`,
    note: 'CMD `mkdir` errors if the directory already exists unless guarded; PowerShell New-Item prints DirectoryInfo.',
  },
  {
    pattern: /^(?:cp\s+-r\s+(\S+)\s+(\S+)|Copy-Item\s+-Recurse\s+(\S+)\s+(\S+))$/i,
    pwsh: (m) => `Copy-Item -Recurse ${m[1] || m[3]} ${m[2] || m[4]}`,
    bash: (m) => `cp -r ${m[1] || m[3]} ${m[2] || m[4]}`,
    cmd: (m) => `robocopy ${m[1] || m[3]} ${m[2] || m[4]} /E`,
    note: 'Trailing slash & existing-target nesting behavior differs between `cp -r`, `Copy-Item -Recurse`, and `robocopy`.',
  },
  {
    pattern: /^(?:rm\s+-rf\s+(.+)|Remove-Item\s+-Recurse\s+-Force\s+(.+)|rmdir\s+\/s\s+\/q\s+(.+))$/i,
    pwsh: (m) => `Remove-Item -Recurse -Force ${m[1] || m[2] || m[3]}`,
    bash: (m) => `rm -rf ${m[1] || m[2] || m[3]}`,
    cmd: (m) => `rmdir /s /q ${m[1] || m[2] || m[3]}`,
    note: 'Destructive: CMD `rmdir` only deletes directories (use `del /f /q` for files); always inspect target path first.',
  },
  {
    pattern: /^(?:grep\s+-rn?\s+["']?([^"'\s]+)["']?\s+(.+)|Select-String\s+-Pattern\s+["']?([^"'\s]+)["']?\s+-Path\s+(.+))$/i,
    pwsh: (m) => `Select-String -Pattern "${m[1] || m[3]}" -Path ${m[2] || m[4]}`,
    bash: (m) => `grep -rn "${m[1] || m[3]}" ${m[2] || m[4]}`,
    cmd: (m) => `findstr /s /n "${m[1] || m[3]}" ${m[2] || m[4]}`,
    note: 'Regex engines differ: PowerShell uses .NET regex, grep uses POSIX BRE/ERE, and CMD findstr supports limited regex.',
  },
  {
    pattern: /^(?:sha256sum\s+(.+)|Get-FileHash\s+-Algorithm\s+SHA256\s+(.+)|certutil\s+-hashfile\s+(.+)\s+SHA256)$/i,
    pwsh: (m) => `Get-FileHash -Algorithm SHA256 ${m[1] || m[2] || m[3]}`,
    bash: (m) => `sha256sum ${m[1] || m[2] || m[3]}`,
    cmd: (m) => `certutil -hashfile ${m[1] || m[2] || m[3]} SHA256`,
    note: 'All compute SHA-256 digests; macOS uses `shasum -a 256` if `sha256sum` is not installed.',
  },
  {
    pattern: /^(?:ps\s+aux|Get-Process|tasklist)$/i,
    pwsh: () => 'Get-Process',
    bash: () => 'ps aux',
    cmd: () => 'tasklist',
    note: 'Column metrics (RSS vs WorkingSet64, CPU time vs %) differ across OS process inspectors.',
  },
  {
    pattern: /^(?:kill\s+-9\s+(\d+)|Stop-Process\s+-Id\s+(\d+)\s+-Force|taskkill\s+\/PID\s+(\d+)\s+\/F)$/i,
    pwsh: (m) => `Stop-Process -Id ${m[1] || m[2] || m[3]} -Force`,
    bash: (m) => `kill -9 ${m[1] || m[2] || m[3]}`,
    cmd: (m) => `taskkill /PID ${m[1] || m[2] || m[3]} /T /F`,
    note: 'Forceful termination does not let the target process flush buffers; `taskkill /T` also terminates child processes.',
  },
  {
    pattern: /^(?:lsof\s+-i\s+-P\s+-n|ss\s+-tlnp|Get-NetTCPConnection\s+-State\s+Listen|netstat\s+-ano)$/i,
    pwsh: () => 'Get-NetTCPConnection -State Listen | Select-Object LocalAddress, LocalPort, OwningProcess',
    bash: () => 'ss -tlnp',
    cmd: () => 'netstat -ano -p TCP | findstr LISTENING',
    note: 'macOS uses `lsof -iTCP -sTCP:LISTEN -n -P`; Linux prefers `ss -tlnp`; Windows supports both `Get-NetTCPConnection` and `netstat -ano`.',
  },
  {
    pattern: /^(?:unzip\s+(.+)|Expand-Archive\s+(?:-Path\s+)?(.+))$/i,
    pwsh: (m) => `Expand-Archive -Path ${m[1] || m[2]} -DestinationPath .`,
    bash: (m) => `unzip ${m[1] || m[2]}`,
    cmd: (m) => `tar -xf ${m[1] || m[2]}`,
    note: 'Windows 10/11 includes bsdtar (`tar -xf`) which natively extracts `.zip` archives in CMD as well.',
  },
];

export interface ErrorDoctorRule {
  pattern: RegExp;
  title: string;
  explanation: string;
  causes: string[];
  suggestions: Array<{ label: string; command: string; riskLevel: RiskLevel }>;
}

export const ERROR_DOCTOR_RULES: ErrorDoctorRule[] = [
  {
    pattern: /EADDRINUSE|address already in use/i,
    title: 'Port Already In Use (EADDRINUSE)',
    explanation: 'Another local process is already listening on the requested TCP/UDP port.',
    causes: ['An existing dev server or daemon is still running in another terminal or background process.'],
    suggestions: [
      { label: 'Inspect listening TCP ports (PowerShell)', command: 'Get-NetTCPConnection -State Listen | Select-Object LocalPort, OwningProcess | Sort-Object LocalPort', riskLevel: 'safe' },
      { label: 'Inspect listening ports (Windows CMD)', command: 'netstat -ano -p TCP | findstr LISTENING', riskLevel: 'safe' },
      { label: 'Inspect listening ports (Unix/WSL)', command: 'lsof -iTCP -sTCP:LISTEN -n -P', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /CommandNotFoundException|is not recognized as an internal or external command|command not found/i,
    title: 'Executable Not Found on PATH',
    explanation: 'The shell could not locate the command binary in any directory listed in PATH.',
    causes: [
      'The tool is not installed yet or was installed in a user directory not added to PATH.',
      'The binary is project-local inside node_modules/.bin or .venv (use pnpm exec / npx / uv run).',
    ],
    suggestions: [
      { label: 'Check PowerShell command resolution', command: 'Get-Command <tool> -ErrorAction SilentlyContinue', riskLevel: 'safe' },
      { label: 'Inspect PATH entries (PowerShell)', command: '$env:PATH -split ";"', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /running scripts is disabled on this system|PSSecurityException|ExecutionPolicy/i,
    title: 'PowerShell Execution Policy Blocked Script',
    explanation: 'Windows PowerShell execution policy prevented running an unsigned `.ps1` script.',
    causes: ['Default Windows PowerShell ExecutionPolicy is `Restricted` for local scripts.'],
    suggestions: [
      { label: 'Inspect current PowerShell execution policies', command: 'Get-ExecutionPolicy -List', riskLevel: 'safe' },
      { label: 'Run a single script with Process-scoped bypass (session only)', command: 'powershell -ExecutionPolicy Bypass -File .\\script.ps1', riskLevel: 'caution' },
    ],
  },
  {
    pattern: /Permission denied \(publickey\)/i,
    title: 'SSH Public-Key Authentication Rejected',
    explanation: 'The remote SSH server rejected the offered public key(s).',
    causes: [
      'No SSH key is loaded into ssh-agent or configured in ~/.ssh/config for that host.',
      'The public key has not been added to your Git hosting account or authorized_keys.',
    ],
    suggestions: [
      { label: 'List keys loaded in ssh-agent', command: 'ssh-add -l', riskLevel: 'safe' },
      { label: 'Test GitHub SSH connection verbosely', command: 'ssh -T -v git@github.com', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /gpg failed to sign the data|failed to write commit object|pinentry/i,
    title: 'Git GPG Commit Signing Failed',
    explanation: 'Git invoked GnuPG to sign a commit, but `gpg` or `pinentry` failed to unlock or locate the configured signing key.',
    causes: [
      'GPG_TTY is unset in Unix/Git Bash or Pinentry could not prompt for the passphrase.',
      'The configured `user.signingkey` is expired, missing, or belongs to a different keyring.',
    ],
    suggestions: [
      { label: 'Inspect Git signing config', command: 'git config --list --show-origin | Select-String "sign|gpg"', riskLevel: 'safe' },
      { label: 'List available GPG secret keys & expiry', command: 'gpg --list-secret-keys --keyid-format=long', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /CONFLICT \(content\):|Merge conflict in/i,
    title: 'Git Merge Conflict',
    explanation: 'Git could not automatically reconcile overlapping changes between two branches or commits.',
    causes: ['Both branches modified the same region of one or more tracked files.'],
    suggestions: [
      { label: 'Inspect unmerged files', command: 'git status -sb', riskLevel: 'safe' },
      { label: 'Check remaining conflict markers', command: 'git diff --check', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /\[rejected\].*non-fast-forward|Updates were rejected because the remote contains work/i,
    title: 'Git Push Rejected (Non-Fast-Forward)',
    explanation: 'The remote branch has new commits that your local branch does not contain yet.',
    causes: ['Someone else (or another machine) pushed commits to the same branch.'],
    suggestions: [
      { label: 'Pull and rebase local commits cleanly', command: 'git pull --rebase', riskLevel: 'caution' },
      { label: 'Fetch and inspect divergence graph', command: 'git fetch --all && git log --oneline --graph --all -n 15', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /detached HEAD|You are in 'detached HEAD' state/i,
    title: 'Git Detached HEAD State',
    explanation: 'HEAD points directly to a commit SHA rather than a named branch.',
    causes: ['You checked out a tag, commit hash, or remote-tracking ref directly.'],
    suggestions: [
      { label: 'Create a branch at current commit to keep work', command: 'git switch -c recovery-branch', riskLevel: 'caution' },
      { label: 'Return to main branch', command: 'git switch main', riskLevel: 'caution' },
    ],
  },
  {
    pattern: /fatal: not a git repository/i,
    title: 'Not Inside a Git Repository',
    explanation: 'Neither the current directory nor any parent directory contains a .git folder.',
    causes: ['You are in a parent or temporary folder outside your project repository.'],
    suggestions: [
      { label: 'Print current directory', command: 'Get-Location', riskLevel: 'safe' },
      { label: 'Initialize a new repository here', command: 'git init', riskLevel: 'caution' },
    ],
  },
  {
    pattern: /EBUSY: resource busy or locked/i,
    title: 'File Handle Locked (EBUSY)',
    explanation: 'Windows prevented access or watching because another process holds an exclusive lock on the path.',
    causes: [
      'A watcher (like Vite) was launched in a broad directory containing OS cache folders.',
      'An open Electron/Node process still holds a lock on a native DLL or build output.',
    ],
    suggestions: [
      { label: 'Verify current working directory', command: 'Get-Location', riskLevel: 'safe' },
      { label: 'List running Node/Electron processes', command: 'Get-Process -Name node,electron -ErrorAction SilentlyContinue', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /EACCES|permission denied|Access is denied/i,
    title: 'Permission Denied (EACCES)',
    explanation: 'The current OS user lacks read, write, or execute permissions on the target file, directory, or socket.',
    causes: [
      'Attempting to write to a system-protected folder or read a locked/restricted file.',
      'File is marked read-only or owned by another user/administrator.',
    ],
    suggestions: [
      { label: 'Inspect file ACL permissions (Windows)', command: 'icacls <path>', riskLevel: 'safe' },
      { label: 'Inspect POSIX file mode (Unix/WSL)', command: 'ls -la <path>', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /ENOENT|No such file or directory|Cannot find path/i,
    title: 'Path or File Not Found (ENOENT)',
    explanation: 'A referenced file, directory, or script target does not exist at the resolved path.',
    causes: ['Typo in relative path, wrong working directory, or missing build output/dependency install.'],
    suggestions: [
      { label: 'List current directory contents', command: 'Get-ChildItem -Force', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /ERESOLVE unable to resolve dependency tree|ERR_PNPM_PEER_DEP/i,
    title: 'Package Manager Peer Dependency Conflict',
    explanation: 'Two packages request incompatible version ranges for a shared peer dependency.',
    causes: ['Upgrading a major framework version (e.g. React/Vite/ESLint) while a plugin expects an older peer range.'],
    suggestions: [
      { label: 'Inspect why conflicting package is installed (pnpm)', command: 'pnpm why <package>', riskLevel: 'safe' },
      { label: 'Inspect outdated packages', command: 'pnpm outdated', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /Cannot connect to the Docker daemon|error during connect.*dockerDesktopLinuxEngine|docker\.sock/i,
    title: 'Docker Daemon Not Running or Inaccessible',
    explanation: 'The Docker CLI could not reach the local Docker Engine socket/pipe.',
    causes: ['Docker Desktop / dockerd is stopped, or the user is not in the `docker` group on Linux.'],
    suggestions: [
      { label: 'Check Docker client/server context', command: 'docker context ls', riskLevel: 'safe' },
      { label: 'Inspect Docker Engine info', command: 'docker info', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /ModuleNotFoundError: No module named/i,
    title: 'Python Module Not Found',
    explanation: 'The active Python interpreter cannot find the imported package in its `sys.path`.',
    causes: [
      'Project virtual environment (`.venv`) is not activated, or dependencies are not synced.',
      'Running system `python` instead of `uv run python` or `.venv\\Scripts\\python.exe`.',
    ],
    suggestions: [
      { label: 'Check which Python binary is active', command: 'python -c "import sys; print(sys.executable)"', riskLevel: 'safe' },
      { label: 'List installed packages in active Python env', command: 'pip list', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /externally-managed-environment|PEP 668/i,
    title: 'Python System Environment Protected (PEP 668)',
    explanation: 'The OS blocks installing pip packages directly into the global system Python to prevent breaking OS tools.',
    causes: ['Running `pip install` outside a virtual environment on modern Debian/Ubuntu/macOS.'],
    suggestions: [
      { label: 'Create a project-local virtual environment', command: 'python -m venv .venv', riskLevel: 'caution' },
      { label: 'Or manage project dependencies with uv', command: 'uv sync', riskLevel: 'caution' },
    ],
  },
  {
    pattern: /JavaScript heap out of memory|FATAL ERROR: Reached heap limit/i,
    title: 'Node.js Heap Out of Memory',
    explanation: 'V8 exceeded its default heap limit during a large build, bundle, or test run.',
    causes: ['Large TypeScript/Vite/Webpack compilation or an accidental memory leak in build plugins.'],
    suggestions: [
      { label: 'Temporarily raise Node heap limit to 4 GB (PowerShell)', command: '$env:NODE_OPTIONS = "--max-old-space-size=4096"', riskLevel: 'caution' },
    ],
  },
  {
    pattern: /ECONNREFUSED|connect ECONNREFUSED/i,
    title: 'Connection Refused (ECONNREFUSED)',
    explanation: 'No service accepted TCP connections on the target host and port.',
    causes: ['Backend/database server is not started yet, or is bound to a different port/interface (e.g. IPv6 `::1` vs `127.0.0.1`).'],
    suggestions: [
      { label: 'Check listening ports on localhost', command: 'Get-NetTCPConnection -State Listen | Select-Object LocalAddress, LocalPort, OwningProcess', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|SELF_SIGNED_CERT_IN_CHAIN/i,
    title: 'TLS / SSL Certificate Verification Failed',
    explanation: 'The client rejected the remote server certificate chain as untrusted, self-signed, or expired.',
    causes: [
      'Corporate proxy/MITM root CA is not in Node/Python trust store, or the target server certificate expired.',
    ],
    suggestions: [
      { label: 'Inspect remote certificate chain with OpenSSL', command: 'openssl s_client -connect <host>:443 -servername <host>', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /MSB8040|Spectre-mitigated libraries/i,
    title: 'Missing Visual Studio Spectre-Mitigated C++ Libraries',
    explanation: 'A native node-gyp addon project requested MSVC Spectre-mitigated libraries that are not installed.',
    causes: ['An optional native rebuild ran instead of using prebuilt N-API binaries.'],
    suggestions: [
      { label: 'Reinstall using workspace lockfile', command: 'corepack pnpm install', riskLevel: 'caution' },
    ],
  },
  {
    pattern: /linker `link\.exe` not found/i,
    title: 'Rust MSVC Linker (link.exe) Not Found',
    explanation: 'Rust MSVC toolchain requires Visual Studio C++ Build Tools (`Desktop development with C++`) to link Windows binaries.',
    causes: ['Visual Studio C++ workload or Windows SDK is not installed or not initialized in PATH.'],
    suggestions: [
      { label: 'Verify installed Rust toolchains', command: 'rustup show', riskLevel: 'safe' },
    ],
  },
  {
    pattern: /error TS2307: Cannot find module|Cannot find package/i,
    title: 'TypeScript / Node Module Resolution Error (TS2307)',
    explanation: 'TypeScript or Node.js could not resolve an imported package or workspace `.d.ts` declaration.',
    causes: [
      'Workspace library package has not been built yet (`dist/` missing), or dependency is not installed in the package.',
    ],
    suggestions: [
      { label: 'Rebuild workspace packages in dependency order', command: 'corepack pnpm build', riskLevel: 'safe' },
    ],
  },
];
