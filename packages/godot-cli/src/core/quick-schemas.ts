// Zod builds a function for each object schema the first time it parses, which pays off over
// thousands of parses. A command makes a handful, so building costs more than it saves: this turns
// it off. An entry point imports it before any module that defines a schema, which reads the
// setting as it is made.
import { z } from 'zod'

z.config({ jitless: true })
