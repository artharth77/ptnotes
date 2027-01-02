import { findAppRoot, readPackageVersion } from './host/paths'

export const APP_VERSION: string = readPackageVersion(findAppRoot(__dirname))
