// dsh-result-render host half: a no-op stub.
// All work happens in the Web client half (./client.js); the host entry only
// exists so the Loader record (cordis.patch.yml) can resolve this package.
export const name = 'dsh-result-render';

export function apply() {}

export default apply;
