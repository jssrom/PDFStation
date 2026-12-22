import base from './playwright.config.ts';
export default { ...base, projects: base.projects.filter((p) => p.name.startsWith('chromium')).map((p) => ({ ...p, use: { ...p.use, channel: 'chrome' } })) };
