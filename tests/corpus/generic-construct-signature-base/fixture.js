export const Base = class {
  constructor(props) {
    Object.assign(this, props);
  }
  read(k) {
    return this[k];
  }
};
