const levels = { debug: 10, info: 20, warn: 30, error: 40 };
const min = levels[process.env.LOG_LEVEL || 'info'] ?? 20;

function write(level, msg, data) {
  if (levels[level] < min) return;
  const line = { t: new Date().toISOString(), level, msg, ...(data || {}) };
  if (data?.err instanceof Error) line.err = { message: data.err.message, stack: data.err.stack };
  (level === 'error' ? process.stderr : process.stdout).write(JSON.stringify(line) + '\n');
}

export const log = {
  debug: (m, d) => write('debug', m, d),
  info: (m, d) => write('info', m, d),
  warn: (m, d) => write('warn', m, d),
  error: (m, d) => write('error', m, d),
};
