// A scratch directory inside the repo so snippets resolve the repo's own
// packages (via symlinks) and its installed dependencies (via ../node_modules).
import fs from 'node:fs';
import path from 'node:path';

export const WORKSPACE_DIR = '.docrot-tmp';

export class Workspace {
  constructor(project) {
    this.project = project;
    this.dir = path.join(project.root, WORKSPACE_DIR);
    this.ready = false;
    this.counter = 0;
  }

  init() {
    if (this.ready) return this.dir;
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(this.dir, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(this.dir, '.gitignore'), '*\n');
    fs.writeFileSync(path.join(this.dir, 'package.json'), '{"private":true}\n');
    for (const pkg of this.project.packages) {
      const link = path.join(this.dir, 'node_modules', ...pkg.name.split('/'));
      fs.mkdirSync(path.dirname(link), { recursive: true });
      try { fs.symlinkSync(pkg.dir, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch {}
    }
    this.ready = true;
    const cleanup = () => this.dispose();
    process.once('exit', cleanup);
    return this.dir;
  }

  file(ext, contents) {
    this.init();
    const p = path.join(this.dir, `snippet-${++this.counter}${ext}`);
    fs.writeFileSync(p, contents);
    return p;
  }

  dispose() {
    if (!this.ready) return;
    try { fs.rmSync(this.dir, { recursive: true, force: true }); } catch {}
    this.ready = false;
  }
}
