import { main } from '../../../out-esm/cli/index.js'
import {
  closeAdmittedEnvironmentStore,
  useInlineEnvironmentStoreForCli
} from '../../../out-esm/shared/remote-runtime/host-store/runtime-environment-store-execution.js'

void main(process.argv.slice(2), undefined, (commandPath) => {
  if (commandPath[0] !== 'serve') {
    useInlineEnvironmentStoreForCli()
  }
}).finally(closeAdmittedEnvironmentStore)
