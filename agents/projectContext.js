'use strict';

class ProjectContext {

  constructor() {
    this.project = null;
  }

  set(dir) {
    this.project = dir;
  }

  get() {
    return this.project;
  }

}

module.exports = new ProjectContext();
