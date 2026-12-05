import http from 'node:http';
import { handle } from './src/app.js';
import { PORT, HOST, BASE_URL } from './src/paths.js';

const server = http.createServer(handle);

server.listen(PORT, HOST, () => {
  console.log(`Regalitos en ${BASE_URL}`);
});

export { server };
