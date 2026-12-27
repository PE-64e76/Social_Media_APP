import { bootstrap } from "./app.bootstrap";

bootstrap().catch((error: Error) => {
    console.error(`Failed to start: ${error.message}`);
    process.exit(1);
});
