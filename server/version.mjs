// Semantic version helpers shared by release storage and API validation.
// Accepted form: MAJOR.MINOR.PATCH with optional -PRERELEASE (no leading zeros,
// no build metadata) so that client and server compare the same subset.
const SEMVER = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-([0-9A-Za-z.-]{1,32}))?$/

export function versionParts(value) {
  const match = SEMVER.exec(String(value ?? '').trim())
  if (!match) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ?? ''
  }
}

export function validVersion(value) {
  return versionParts(value) !== null
}

// Returns <0 when a<b, 0 when equal and >0 when a>b. Invalid versions sort last.
export function compareVersions(a, b) {
  const left = versionParts(a)
  const right = versionParts(b)
  if (!left && !right) return 0
  if (!left) return 1
  if (!right) return -1
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] - right[key]
  }
  if (!left.pre && right.pre) return 1
  if (left.pre && !right.pre) return -1
  if (!left.pre && !right.pre) return 0
  const leftParts = left.pre.split('.')
  const rightParts = right.pre.split('.')
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const x = leftParts[index]
    const y = rightParts[index]
    if (x === undefined) return -1
    if (y === undefined) return 1
    const xNumeric = /^\d+$/.test(x)
    const yNumeric = /^\d+$/.test(y)
    if (xNumeric && yNumeric) {
      if (Number(x) !== Number(y)) return Number(x) - Number(y)
    } else if (xNumeric !== yNumeric) {
      return xNumeric ? -1 : 1
    } else if (x !== y) {
      return x < y ? -1 : 1
    }
  }
  return 0
}
