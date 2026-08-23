export const applicationModes = ['all', 'gateway', 'manage', 'merchant', 'channel', 'agent', 'task'] as const;

export type ApplicationMode = (typeof applicationModes)[number];

const defaultPorts: Record<ApplicationMode, number> = {
  all: 3000,
  gateway: 12305,
  merchant: 12306,
  channel: 12307,
  manage: 12309,
  agent: 12310,
  task: 12311,
};

export function readApplicationMode(value: string | undefined): ApplicationMode {
  const mode = value ?? 'all';

  if (applicationModes.includes(mode as ApplicationMode)) {
    return mode as ApplicationMode;
  }

  throw new Error(`APP_MODE must be one of: ${applicationModes.join(', ')}.`);
}

export function defaultPortForMode(mode: ApplicationMode): number {
  return defaultPorts[mode];
}
