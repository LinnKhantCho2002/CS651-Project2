import {createApp} from './app.js';
import {readConfig} from './config.js';
const config = readConfig();
const {app, close} = createApp({config});
const server = app.listen(config.port, process.env.ROOMWISE_LISTEN_HOST || '0.0.0.0', () => {
  console.log(`Roomwise: ${config.origin} (port ${config.port})`);
  console.log(`Firebase configuration: ${config.authConfigured ? 'present; live verification required' : 'missing'}. Photos configuration: ${config.photosConfigured ? 'present; consent required' : 'missing'}.`);
});
function shutdown() {close(); server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 5000).unref();}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
