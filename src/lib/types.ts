export type NodeType = 'dgx-spark' | 'gpu-host';
export type Connection = 'local' | 'ssh';

export interface LlmPort {
  port: number;
  label: string;
}

export interface NodeConfig {
  id: string;
  name: string;
  type: NodeType;
  connection: Connection;
  host: string;
  sshUser: string;
  sshPort: number;
  sshKeyPath: string | null;
  llmPorts: LlmPort[];
  macAddress: string | null;
  enabled: boolean;
  order: number;
  createdAt: string;
  hasPassword: boolean;
}

export interface ThrottleReason {
  key: string;
  label: string;
  severity: 'info' | 'warning' | 'serious';
}

export interface GpuEngines {
  encoder: number | null;
  decoder: number | null;
  jpeg: number | null;
  ofa: number | null;
}

export interface Gpu {
  index: number;
  name: string;
  driver: string | null;
  utilization: number | null;
  memoryUtilization: number | null;
  memoryTotal: number | null;
  memoryUsed: number | null;
  memoryPercent: number | null;
  temperature: number | null;
  /* Degrees left before the driver starts cutting clocks. */
  temperatureHeadroom: number | null;
  powerDraw: number | null;
  powerLimit: number | null;
  clockSm: number | null;
  clockSmMax: number | null;
  clockSmPercent: number | null;
  clockMemory: number | null;
  pstate: string | null;
  fanSpeed: number | null;
  /* null when the driver does not report clock-event reasons at all. */
  throttleReasons: ThrottleReason[] | null;
  engines: GpuEngines;
  enginesActive: boolean;
  /* Physical SM count from the CUDA driver API; null when the probe failed. */
  smCount: number | null;
  isUnified: boolean;
}

export interface GpuProcess {
  pid: number;
  name: string;
  command: string;
  memory: number | null;
  /* Share of SM time, from nvidia-smi pmon; null when it does not report one. */
  sm: number | null;
}

export interface Mount {
  device: string;
  mount: string;
  total: number;
  used: number;
  available: number;
  percent: number;
}

export interface Interface {
  name: string;
  rxBytes: number;
  txBytes: number;
  rxRate: number;
  txRate: number;
}

/*
 * One RDMA port (a ConnectX-7 on a Spark). RDMA and IP counters are disjoint:
 * NCCL over RoCE never reaches /proc/net/dev, so the rdma* figures are traffic
 * the network panel cannot see. Rates are bytes/s; rx/txRate are the sums.
 */
export interface ConnectxPort {
  id: string;
  device: string;
  port: number;
  /* ACTIVE, DOWN, INIT, ... */
  state: string;
  /* Negotiated link rate; null when the port is not ACTIVE. */
  rateGbps: number | null;
  linkLayer: string | null;
  pciAddress: string | null;
  netdev: string | null;
  /* Used to pair rails across nodes: the far end's MAC appears in neighbors. */
  mac: string | null;
  addresses: string[];
  neighbors: string[];
  rdmaRxRate: number;
  rdmaTxRate: number;
  ipRxRate: number;
  ipTxRate: number;
  rxRate: number;
  txRate: number;
  /* Busier direction against the link rate, 0-100; null when down. */
  utilization: number | null;
  /* Congestion notifications handled, and sequence errors / ack timeouts, per second. */
  cnpRate: number;
  retransmitRate: number;
}

export interface LinkEnd {
  device: string;
  netdev: string | null;
  address: string | null;
}

/* A cable (one or more rails) between two monitored nodes. Rates are bytes/s
 * and read from a's side: abRate is what a sends to b. */
export interface NodeLink {
  id: string;
  a: { nodeId: string; name: string };
  b: { nodeId: string; name: string };
  rails: {
    a: LinkEnd;
    b: LinkEnd;
    /* 'mac' is exact; 'subnet' is the fallback when the neighbour entry expired. */
    matchedBy: 'mac' | 'subnet';
    rateGbps: number | null;
    abRate: number;
    baRate: number;
    rdmaRate: number;
    utilization: number | null;
  }[];
  rateGbps: number | null;
  abRate: number;
  baRate: number;
  rdmaRate: number;
  /* The busiest rail's utilisation. */
  utilization: number | null;
}

export interface ThermalZone {
  label: string;
  celsius: number;
}

export interface LlmStatus {
  id: string;
  label: string;
  port: number;
  online: boolean;
  backend: string | null;
  models: string[];
  error: string | null;
  latencyMs: number | null;
  decodeRate: number;
  prefillRate: number;
  /* Prompt tokens served from the prefix cache. vLLM counts these inside its
   * prompt-token total, so this is the part of prefillRate that cost nothing;
   * cachedShare is the cumulative fraction, null when a backend never reports it. */
  cachedRate: number;
  cachedShare: number | null;
  /* Cumulative counters. Prefill is bursty, so these stay informative between
   * requests where the rates above sit at zero. */
  promptTokens: number | null;
  cachedTokens: number | null;
  /* Tokens over the trailing 10 minutes, as counter deltas. `complete` is false
   * while the window is still filling, so a partial span can be labelled as one. */
  window: {
    seconds: number;
    complete: boolean;
    decode: number;
    prefill: number;
    cached: number;
  } | null;
  running: number | null;
  queued: number | null;
  kvCacheUsage: number | null;
}

export interface Container {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string[];
  createdAt: string;
}

export type ContainerAction = 'start' | 'stop' | 'restart';

export type HfRepoType = 'model' | 'dataset' | 'space';
export type HfJobStatus =
  | 'starting'
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'blocked'
  | 'orphaned';

export interface HfRepo {
  id: string;
  repoId: string;
  repoType: HfRepoType;
  /* null when hf reported a size it could not express in bytes. */
  sizeBytes: number | null;
  sizeText: string;
  lastAccessed: string;
  lastModified: string;
  refs: string[];
}

export interface HfJob {
  id: string;
  repoId: string;
  repoType: HfRepoType;
  revision: string | null;
  status: HfJobStatus;
  totalBytes: number | null;
  downloadedBytes: number;
  /* null when the total could not be determined - show bytes, not a fake bar. */
  percent: number | null;
  message: string | null;
  startedAt: number | null;
}

export interface HfState {
  available: boolean;
  error: string | null;
  bin: string | null;
  version: string | null;
  /* null means hf is installed but nobody is logged in. */
  user: string | null;
  cacheDir: string | null;
  repos: HfRepo[];
  totalBytes: number;
  jobs: HfJob[];
  reclaimable: {
    incompleteFiles: number;
    incompleteBytes: number;
    pruneBytes: number | null;
    pruneRevisions: number;
  };
  scannedAt: number | null;
}

export interface HfDeletePreview {
  repoId: string;
  repoType: HfRepoType;
  repos: number;
  revisions: number;
  sizeText: string;
  sizeBytes: number | null;
}

export type RunPhase = 'download' | 'image' | 'launch' | 'wait' | 'ready';

export type RunStatus =
  | 'starting'
  | 'downloading'
  | 'pulling'
  | 'launching'
  | 'waiting'
  | 'ready'
  | 'failed'
  | 'cancelled'
  | 'blocked'
  | 'orphaned';

/* A whole serving configuration - weights, image and every flag - rather than a
 * template with blanks. Served once per connection; it never changes at runtime. */
export type RecipeRuntime = 'vllm' | 'sglang' | 'service';

export interface Recipe {
  id: string;
  /* 'vllm' and 'sglang' have weights, serving flags and a KV cache to size;
   * 'service' is a container that brings its own entrypoint and declares a flat
   * figure. */
  runtime: RecipeRuntime;
  name: string;
  summary: string;
  modelRepoId: string | null;
  draftRepoId: string | null;
  imageRef: string;
  buildsImage: boolean;
  port: number;
  containerName: string;
  /* Read back out of the recipe's own flags; null when it left the choice to
   * the engine by not setting them. */
  contextLength: number | null;
  concurrency: number | null;
  weightsBytes: number;
  /* How this engine spells the tuned flags, for the argv preview. Null for a
   * service, which takes no serving flags at all. */
  flags: { context: string; requests: string; memory: string } | null;
  args: string[];
  notes: string[];
}

export interface PlanIssue {
  code: string;
  message: string;
}

/* Recomputed on every poll against that poll's own figures, so what the panel
 * shows and what the server will allow can never disagree. */
export interface RecipePlan {
  recipeId: string;
  fits: boolean;
  /* The host port this plan was priced and conflict-checked against - the
   * recipe's own unless the port was overridden. */
  port: number;
  defaultPort: number;
  memory: {
    unified: boolean;
    weightsBytes: number;
    /* Non-torch allocations, peak activation and CUDA graph capture. */
    overheadBytes: number;
    /* The term that moves with the tuning below. */
    kvBytes: number;
    kvTokens: number;
    /* Recurrent state, which costs per REQUEST rather than per token. Zero for
     * everything but a hybrid model served by an engine that pools it. */
    stateBytes: number;
    requiredBytes: number;
    /* What vLLM will actually ask for: its utilisation fraction of total. */
    claimBytes: number | null;
    availableBytes: number | null;
    totalBytes: number | null;
  };
  /* What this plan was priced at, and the room to move. Null for a service
   * recipe: there is nothing to tune, so the panel shows no sliders. */
  tuning: {
    contextLength: number;
    maxRequests: number;
    gpuMemoryUtilization: number | null;
    /* The smallest fraction that still covers the settings above. */
    minUtilization: number | null;
    /* The flag the fraction is passed as: --gpu-memory-utilization on vLLM,
     * --mem-fraction-static on SGLang. */
    memoryFlag: string;
    /* False once the user has pinned a fraction of their own. */
    automatic: boolean;
    contextOptions: number[];
    requestOptions: number[];
  } | null;
  disk: {
    downloadBytes: number;
    availableBytes: number | null;
    mount: string | null;
  };
  repos: { repoId: string; repoType: HfRepoType; cached: boolean }[];
  /* null when the node's image list has not been read yet. */
  imagePresent: boolean | null;
  blockers: PlanIssue[];
  warnings: PlanIssue[];
}

export interface Run {
  id: string;
  recipeId: string;
  recipeName: string;
  modelRepoId: string;
  containerName: string;
  port: number | null;
  /* The token itself stays on the server. This is enough to recognise which
   * key a run is serving behind; the full value is a separate request. */
  hasApiKey: boolean;
  apiKeyPreview: string | null;
  phase: RunPhase | null;
  status: RunStatus;
  totalBytes: number | null;
  downloadedBytes: number;
  /* Only the download phase has a denominator; every other phase reports null. */
  percent: number | null;
  message: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface PlannerState {
  runs: Run[];
  plans: RecipePlan[];
}

export interface SparkSpec {
  platform: string;
  soc: string;
  gpu: string;
  cpu: string;
  cpuCores: number;
  memoryBytes: number;
  memoryType: string;
  memoryBandwidthGBs: number;
  aiPerformance: string;
  networking: string;
  powerWatts: number;
}

export interface NodeSnapshot {
  nodeId: string;
  name: string;
  type: NodeType;
  online: boolean;
  stale?: boolean;
  error: string | null;
  collectedAt: number;
  spec: SparkSpec | null;
  host?: { hostname: string; kernel: string; arch: string; model: string };
  uptimeSeconds?: number;
  load?: { load1: number; load5: number; load15: number };
  cpu?: {
    model: string;
    cores: number;
    /* null until a second sample exists to diff against. */
    percent: number | null;
    cores_percent: number[];
    runnable: number;
  };
  memory?: {
    total: number;
    used: number;
    available: number;
    cached: number;
    buffers: number;
    swapTotal: number;
    swapUsed: number;
    percent: number;
  };
  gpus: Gpu[];
  gpuProcesses: GpuProcess[];
  containers: Container[];
  /* Local image tags, so the planner knows what still has to be pulled. */
  dockerImages: string[];
  /* False when Docker is absent or unreachable; dockerError says which. */
  dockerAvailable: boolean;
  dockerError: string | null;
  hf: HfState;
  planner: PlannerState;
  thermal: ThermalZone[];
  storage: Mount[];
  network: Interface[];
  /* Empty on hosts without RDMA devices. Optional for snapshots from an older server. */
  connectx?: ConnectxPort[];
  llm: LlmStatus[];
}

export interface Snapshot {
  at: number;
  demoMode: boolean;
  pollIntervalMs: number;
  nodes: NodeSnapshot[];
  /* Optional for snapshots from an older server. */
  links?: NodeLink[];
}

export interface History {
  timestamps: number[];
  gpuUtilization: number[];
  gpuMemoryPercent: number[];
  gpuTemperature: number[];
  gpuPower: number[];
  cpuPercent: number[];
  memoryPercent: number[];
  networkRx: number[];
  networkTx: number[];
  connectxRx: number[];
  connectxTx: number[];
  llmDecodeRate: number[];
  llmPrefillRate: number[];
}

export type HistoryMap = Record<string, History>;

export interface TestResult {
  connection: { ok: boolean; detail: string | null; hostKeys?: string[] };
  gpu: { ok: boolean; detail: string | null };
  llm: { port: number; ok: boolean; detail: string | null }[];
}

/*
 * A control-plane secret. The value is write-only: the server reports whether
 * one is stored and the last four characters of it, never the secret itself.
 */
export interface VaultEntry {
  name: string;
  label: string;
  summary: string;
  /* What a valid value looks like, shown under the field. */
  hint: string;
  placeholder: string;
  set: boolean;
  preview: string | null;
  updatedAt: string | null;
}
