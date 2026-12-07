// Trusted creator-owned check. Candidate files are read as data, never executed.
import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [candidateArg, kitArg, trustedArg] = process.argv.slice(2);
if (!trustedArg) throw new Error('Expected candidate directory, pinned kit directory, trusted base directory.');
const candidate = resolve(candidateArg), kit = resolve(kitArg), trusted = resolve(trustedArg);
for (const root of [candidate, kit, trusted]) if (await realpath(root) !== root || !(await lstat(root)).isDirectory()) throw new Error('Check roots must be real directories.');
const { parseRecord, parseJsonStrict, canonicalJson } = await import(pathToFileURL(join(kit, 'dist/src/contracts/index.js')).href);
const { parseTrustedPolicy } = await import(pathToFileURL(join(kit, 'dist/src/github/index.js')).href);
const { createJoinPrompt } = await import(pathToFileURL(join(kit, 'dist/src/site/index.js')).href);
const repository = process.env.ACK_EXPECTED_REPOSITORY;
if (repository !== 'philipbankier/agent-contribution-pilot') throw new Error('Unexpected pilot repository.');
async function bytes(root, path, max = 1048576) {
  if (!path || path.split('/').some(p => !p || p === '.' || p === '..' || p.includes('\\'))) throw new Error('Unsafe input path.');
  let current = root;
  for (const part of path.split('/')) { current = join(current, part); if ((await lstat(current)).isSymbolicLink()) throw new Error(`Links are not accepted: ${path}`); }
  const stat = await lstat(current);
  if (!stat.isFile() || stat.size > max) throw new Error(`Non-file or oversized input: ${path}`);
  const data = await readFile(current);
  if (data.length !== stat.size) throw new Error(`Input changed: ${path}`);
  return data;
}
const json = async (root, path) => parseJsonStrict(await bytes(root, path));
const same = (a, b, message) => { if (canonicalJson(a) !== canonicalJson(b)) throw new Error(message); };
const exact = async (path, root = trusted, other = path) => { if (!(await bytes(candidate, path)).equals(await bytes(root, other))) throw new Error(`Reviewed file differs: ${path}`); };
const project = parseRecord('project', await bytes(candidate, 'project.json'));
if (project.repository !== repository || project.id !== 'agent-contribution-pilot' || project.maintainers.join(',') !== 'philipbankier') throw new Error('Project identity changed.');
const taskPath = 'tasks/impossible-sculpture/desktop-v2/task.json';
same(project.tasks, [taskPath], 'This pilot permits only its exact starter task.');
const task = parseRecord('task', await bytes(candidate, taskPath));
same(task, parseRecord('task', await bytes(kit, `examples/starter/${taskPath}`)), 'Starter task/condition differs from the reviewed release.');
const seedPath = 'tasks/impossible-sculpture/desktop-v2/seed.txt';
await exact(seedPath, kit, `examples/starter/${seedPath}`);
if (createHash('sha256').update(await bytes(candidate, seedPath)).digest('hex') !== task.seed.sha256) throw new Error('Seed digest differs.');
const limits = { artifact_total_bytes: 33554432, native_export_bytes: 16777216, part_size_bytes: 1048576, part_count: 128, expanded_bytes: 67108864 };
for (const [key, ceiling] of Object.entries(limits)) if (project.limits[key] > ceiling) throw new Error(`Pilot limit exceeds approved ceiling: ${key}`);
const pin = await json(candidate, '.github/contribute/toolchain.json');
same(pin, await json(trusted, '.github/contribute/toolchain.json'), 'Candidate cannot replace the trusted release pin.');
if (pin.repository !== 'philipbankier/agent-contribution-kit' || project.kit_version !== (await json(kit, 'package.json')).version) throw new Error('Pinned kit identity/version differs.');
const policy = parseTrustedPolicy(await json(candidate, '.github/contribute/policy.json'));
same(policy, parseTrustedPolicy(await json(trusted, '.github/contribute/policy.json')), 'Candidate cannot replace the trusted policy.');
if (policy.repository !== repository || policy.required_status_context !== 'contribution/admission' || policy.maintenance_checks.length !== 1 || policy.maintenance_checks[0].name !== 'Pilot configuration') throw new Error('Unexpected check policy.');
const setup = await json(candidate, 'creator-setup.json');
if (setup.status !== 'configured_not_verified' || setup.redistribution_confirmed !== true || setup.evaluation_owner !== 'philipbankier' || setup.storage_budget_bytes !== 536870912 || setup.baseline_custody !== 'full_source') throw new Error('Unexpected creator setup declaration.');
const templatePaths = [
  'AGENTS.md', '.github/workflows/contribution-notification.yml', '.github/workflows/contribution-validation.yml',
  ...['bootstrap.mjs', 'common.mjs', 'validate.mjs', 'status.mjs'].map(name => `.github/contribute/${name}`)
];
for (const path of templatePaths) await exact(path, kit, `templates/project/${path}`);
for (const path of ['.github/contribute/check-project.mjs', '.github/workflows/pilot-maintenance.yml']) await exact(path);
await exact('LICENSE', kit);
const expectedJoin = `# Contribute with your agent\n\nCopy the text below into your agent.\n\n\`\`\`text\n${createJoinPrompt(project, pin)}\`\`\`\n`;
if ((await bytes(candidate, 'JOIN.md')).toString('utf8') !== expectedJoin) throw new Error('Joining prompt differs from the exact project/release.');
if ((await bytes(candidate, 'README.md')).length < 100) throw new Error('Pilot README is missing.');
const allowed = new Set(['project.json', 'creator-setup.json', 'JOIN.md', 'README.md', 'LICENSE', '.gitignore', taskPath, seedPath, ...templatePaths, '.github/contribute/policy.json', '.github/contribute/toolchain.json', '.github/contribute/check-project.mjs', '.github/workflows/pilot-maintenance.yml']);
let count = 0, total = 0;
async function inventory(prefix = '') {
  for (const entry of await readdir(join(candidate, prefix), { withFileTypes: true })) {
    if (!prefix && entry.name === '.git') continue;
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (++count > 10000 || entry.isSymbolicLink() || (!entry.isDirectory() && !entry.isFile())) throw new Error('Unsafe or oversized repository inventory.');
    if (entry.isDirectory()) { await inventory(path); continue; }
    const data = await bytes(candidate, path);
    total += data.length;
    if (total > 16 * 1024 * 1024) throw new Error('Pilot source/record payload exceeds its bucket.');
    if (allowed.has(path)) continue;
    if (/^submissions\/[a-f0-9-]{36}\/submission\.json$/.test(path)) parseRecord('submission', data, { limits: project.limits, task });
    else if (/^submissions\/[a-f0-9-]{36}\/note\.txt$/.test(path)) { if (data.length > project.limits.contributor_note_bytes) throw new Error('Note exceeds limit.'); }
    else if (/^evaluations\/[a-z0-9_-]+\.json$/.test(path)) parseRecord('evaluation', data);
    else if (/^references\/[a-z0-9_-]+\.json$/.test(path)) parseRecord('reference-entry', data);
    else throw new Error(`Unreviewed pilot path: ${path}`);
  }
}
await inventory();
console.log(JSON.stringify({ status: 'pilot_configuration_pass', task: `${task.id}@${task.revision}`, seed_sha256: task.seed.sha256, kit_version: project.kit_version, inspected_entries: count, inspected_bytes: total, admission: 'not_performed', public_setup: 'not_certified' }));
