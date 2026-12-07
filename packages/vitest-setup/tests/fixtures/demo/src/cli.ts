// Prints the parity of the number it is given; only a child process runs it.
import { parity } from './parity.ts'

process.stdout.write(parity(Number(process.argv[2])))
