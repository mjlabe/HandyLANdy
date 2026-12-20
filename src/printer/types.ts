export type CameraProtocol = 'rtsps' | 'jpeg';

export interface NotificationPreferences {
  enabled: boolean;
  completed: boolean;
  issues: boolean;
  progressPercent?: number;
  intervalMinutes?: number;
}

export interface PrinterProfile {
  id: string;
  name: string;
  host: string;
  serial: string;
  model: string;
  cameraProtocol: CameraProtocol;
  trustSelfSigned: boolean;
  notifications?: NotificationPreferences;
}

export interface FilamentTray {
  id: string;
  material?: string;
  color?: string;
  remaining?: number;
}

export interface AmsUnit {
  id: string;
  humidity?: number;
  temperature?: number;
  trays: FilamentTray[];
}

export interface PrinterStatus {
  lastReportAt?: number;
  jobName?: string;
  jobId?: string;
  gcodeFile?: string;
  printError?: number;
  hmsErrors?: string[];
  state?: string;
  progress?: number;
  remainingMinutes?: number;
  remainingMinutesReportedAt?: number;
  layer?: number;
  totalLayers?: number;
  nozzleTemperature?: number;
  nozzleTarget?: number;
  bedTemperature?: number;
  bedTarget?: number;
  chamberTemperature?: number;
  partFan?: number;
  auxiliaryFan?: number;
  chamberFan?: number;
  lightOn?: boolean;
  ams?: AmsUnit[];
}

export type ConnectionState =
  'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'failed';

export interface SessionSnapshot {
  connection: ConnectionState;
  status: PrinterStatus;
  error?: string;
}

export interface PrinterSession {
  start(profile: PrinterProfile, accessCode: string): void;
  stop(): void;
  execute(command: PrinterCommand): Promise<void>;
  subscribe(listener: (snapshot: SessionSnapshot) => void): () => void;
}

export type PrinterCommand = { type: 'pause' | 'resume' | 'stop' } | { type: 'light'; on: boolean };
