import path from "path";
import { Binary } from "./Binary";
import { Config as ConfigClass } from './Config';
import { ProcessResponse, ResponseEngine } from "../@types/Engine";
import { BinaryType } from "../@types/Binary";
import { createRequire } from 'module';
import * as net from 'net';
import { spawn, ChildProcess } from "child_process";

// Almacén global de servidores TCP y conexiones persistentes
const globalTcpServers = new Map<string, { port: number, process: ChildProcess | null }>();
const globalTcpConnections = new Map<string, net.Socket | null>();

// Cola de peticiones para cada conexión (evita race conditions)
const connectionQueues = new Map<string, Array<{
    args: string[],
    resolve: (value: any) => void,
    reject: (reason: any) => void
}>>();
const connectionProcessing = new Map<string, boolean>();

// Query Cache para evitar JSON.parse repetido
const queryCache = new Map<string, any>();
let cacheSize = 0;
const MAX_CACHE_SIZE = 500;

class QueryEngine {
    private name: string;
    private config: any;
    private arguments: any;
    private binary: BinaryType | null = null;
    private timeout: number;
    private connectionId: string;
    private tcpPort: number;

    constructor(name: string, timeout = 30000) {
        this.name = name;
        this.config = this.setConfig(name);
        this.arguments = this.setArguments();
        this.timeout = timeout;
        this.connectionId = `${name}_query_engine_${this.config.type}_${this.config.config.DATABASE}_${this.config.config.HOST || 'localhost'}`;
        this.tcpPort = this.generatePort();
    }

    private generatePort(): number {
        // Empezar desde el puerto 9944 y buscar hacia abajo
        return 9944;
    }

    private async findAvailablePort(startPort: number): Promise<number> {
        for (let port = startPort; port >= 9900; port--) {
            if (await this.isPortAvailable(port)) {
                return port;
            }
        }
        throw new Error('No available ports found in range 9900-9944');
    }

    private isPortAvailable(port: number): Promise<boolean> {
        return new Promise((resolve) => {
            const tester = net.createServer();

            tester.once('error', () => resolve(false));
            tester.once('listening', () => {
                tester.close();
                resolve(true);
            });

            tester.listen(port, '127.0.0.1');
        });
    }

    async initializeBinary(): Promise<void> {
        if (!this.binary) {
            this.binary = await Binary.get();
        }
    }

    setArguments() {
        let args = [];
        if (this.config.type == 'sqlite') {
            args = [
                '--id', 'dbcube-' + this.name,
                '--database-ref', this.name,
                '--database', this.config.config.DATABASE + ".db",
                '--motor', this.config.type
            ];
        } else {
            args = [
                '--id', 'dbcube-' + this.name,
                '--database-ref', this.name,
                '--database', this.config.config.DATABASE,
                '--host', this.config.config.HOST,
                '--port', this.config.config.PORT,
                '--user', this.config.config.USER,
                '--password', this.config.config.PASSWORD,
                '--motor', this.config.type
            ];
        }
        return args;
    }

    setConfig(name: string) {
        const configInstance = new ConfigClass();

        try {
            const configFilePath = path.resolve(process.cwd(), 'dbcube.config.js');
            const requireUrl = typeof __filename !== 'undefined' ? __filename : process.cwd();
            const require = createRequire(requireUrl);
            // Clear require cache to ensure fresh load (safe check for bundled environments)
            if (require.cache && require.resolve) {
                try {
                    delete require.cache[require.resolve(configFilePath)];
                } catch (e) {
                    // Ignore errors in bundled environments
                }
            }
            const configModule = require(configFilePath);
            const configFn = configModule.default || configModule;

            if (typeof configFn === 'function') {
                configFn(configInstance);
            } else {
                console.error('❌ El archivo dbcube.config.js no exporta una función.');
            }
        } catch (error: any) {
            console.error('❌ Error loading config file:', error.message);
            if (error.code === 'MODULE_NOT_FOUND') {
                console.error('❌ Config file not found, please create a dbcube.config.js file');
            }
        }

        return configInstance.getDatabase(name);
    }

    getConfig() {
        return this.config;
    }

    async run(binary: string, args: string[]): Promise<ResponseEngine> {
        // Detectar si es una acción execute de query_engine
        const actionIndex = args.findIndex(arg => arg === '--action');
        const isExecuteAction = actionIndex !== -1 && args[actionIndex + 1] === 'execute';
        const isQueryEngine = binary === 'query_engine';

        if (isQueryEngine && isExecuteAction) {
            // Solo query_engine con execute usa servidor TCP con cola
            return this.executeWithTcpServer(args);
        } else {
            // Para otras acciones, usar método normal
            return this.createProcess(binary, args);
        }
    }

    private async executeWithTcpServer(args: string[]): Promise<ResponseEngine> {
        const serverInfo = globalTcpServers.get(this.connectionId);

        // Si no hay servidor TCP, iniciarlo
        if (!serverInfo || !serverInfo.process || serverInfo.process.killed) {
            await this.startTcpServer();
            // Solo verificar la primera vez
            await this.waitForServerReady();
        }

        // Enviar consulta via TCP con sistema de cola
        return this.sendTcpRequestFast(args);
    }

    private async waitForServerReady(): Promise<void> {
        const maxRetries = 10;
        const retryDelay = 500; // 500ms entre intentos

        const serverInfo = globalTcpServers.get(this.connectionId);
        if (!serverInfo) {
            throw new Error('Server not found');
        }

        for (let i = 0; i < maxRetries; i++) {
            if (await this.isServerResponding(serverInfo.port)) {
                return;
            }
            await this.sleep(retryDelay);
        }
        throw new Error('TCP server failed to become ready within timeout');
    }

    private async isServerResponding(port: number): Promise<boolean> {
        return new Promise((resolve) => {
            const client = new net.Socket();
            const timeout = setTimeout(() => {
                client.destroy();
                resolve(false);
            }, 1000);

            client.connect(port, '127.0.0.1', () => {
                clearTimeout(timeout);
                client.destroy();
                resolve(true);
            });

            client.on('error', () => {
                clearTimeout(timeout);
                resolve(false);
            });
        });
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    private getCachedDML(dmlJson: string): any {
        // Buscar en cache primero
        if (queryCache.has(dmlJson)) {
            return queryCache.get(dmlJson);
        }

        // Parse y guardar en cache si hay espacio
        const parsed = JSON.parse(dmlJson);

        if (cacheSize < MAX_CACHE_SIZE) {
            queryCache.set(dmlJson, parsed);
            cacheSize++;
        }

        return parsed;
    }

    private async startTcpServer(): Promise<void> {
        await this.initializeBinary();

        if (!this.binary) {
            throw new Error('Binary not initialized');
        }

        // Buscar puerto disponible
        this.tcpPort = await this.findAvailablePort(this.tcpPort);

        return new Promise((resolve, reject) => {
            // Iniciar el query_engine como servidor TCP
            const serverArgs = [...this.arguments, '--action', 'server', '--tcp-port', this.tcpPort.toString()];
            const serverProcess = spawn(this.binary!['query_engine' as keyof BinaryType], serverArgs);

            let started = false;

            const timeout = setTimeout(() => {
                if (!started) {
                    serverProcess.kill();
                    reject(new Error('TCP server startup timeout'));
                }
            }, 15000); // Aumentar timeout a 15 segundos

            serverProcess.stdout.on('data', (data) => {
                const output = data.toString();

                if (output.includes('TCP Server listening on')) {
                    if (!started) {
                        started = true;
                        clearTimeout(timeout);
                        globalTcpServers.set(this.connectionId, {
                            port: this.tcpPort,
                            process: serverProcess
                        });
                        resolve();
                    }
                }
            });

            serverProcess.stderr.on('data', (data) => {
                console.error(`[query_engine TCP Server Error] ${data.toString().trim()}`);
            });

            serverProcess.on('close', (code) => {
                globalTcpServers.delete(this.connectionId);
            });

            serverProcess.on('error', (error) => {
                if (!started) {
                    clearTimeout(timeout);
                    reject(error);
                }
            });
        });
    }

    private async sendTcpRequestFast(args: string[]): Promise<ResponseEngine> {
        // Usar sistema de cola para serializar peticiones y evitar race conditions
        return new Promise((resolve, reject) => {
            // Agregar petición a la cola
            let queue = connectionQueues.get(this.connectionId);
            if (!queue) {
                queue = [];
                connectionQueues.set(this.connectionId, queue);
            }

            queue.push({ args, resolve, reject });

            // Procesar cola si no se está procesando
            this.processQueue();
        });
    }

    private async processQueue(): Promise<void> {
        // Si ya se está procesando esta cola, salir
        if (connectionProcessing.get(this.connectionId)) {
            return;
        }

        const queue = connectionQueues.get(this.connectionId);
        if (!queue || queue.length === 0) {
            return;
        }

        // Marcar como procesando
        connectionProcessing.set(this.connectionId, true);

        try {
            // Obtener información del servidor
            const serverInfo = globalTcpServers.get(this.connectionId);
            if (!serverInfo) {
                throw new Error('Server not initialized');
            }

            // Procesar peticiones de forma secuencial
            while (queue.length > 0) {
                const request = queue.shift();
                if (!request) break;

                try {
                    // Verificar si hay conexión persistente
                    let connection = globalTcpConnections.get(this.connectionId);

                    if (!connection || connection.destroyed || connection.readyState !== 'open') {
                        // Crear nueva conexión si no existe
                        connection = await this.createNewConnection(serverInfo.port);
                        globalTcpConnections.set(this.connectionId, connection);
                    }

                    // Ejecutar petición y esperar respuesta
                    const result = await this.executeOnConnection(connection, request.args);
                    request.resolve(result);
                } catch (error) {
                    // Si hay error, limpiar conexión y rechazar
                    globalTcpConnections.delete(this.connectionId);
                    request.reject(error);
                }
            }
        } finally {
            // Marcar como no procesando
            connectionProcessing.set(this.connectionId, false);
        }
    }

    private async createNewConnection(port: number): Promise<net.Socket> {
        return new Promise((resolve, reject) => {
            const client = new net.Socket();
            client.setNoDelay(true);
            client.setKeepAlive(true, 60000);

            const timeout = setTimeout(() => {
                client.destroy();
                reject(new Error('Connection timeout'));
            }, 5000);

            client.connect(port, '127.0.0.1', () => {
                clearTimeout(timeout);
                resolve(client);
            });

            client.on('error', (error) => {
                clearTimeout(timeout);
                reject(error);
            });
        });
    }

    private async executeOnConnection(connection: net.Socket, args: string[]): Promise<ResponseEngine> {
        return new Promise((resolve, reject) => {
            // Convertir args en un objeto de comando
            const command: any = {};

            for (let i = 0; i < args.length; i += 2) {
                if (args[i].startsWith('--')) {
                    const key = args[i].substring(2); // Remover '--'
                    const value = args[i + 1];
                    command[key] = value;
                }
            }

            let responseBuffer = '';
            let isResolved = false;

            const timeout = setTimeout(() => {
                if (!isResolved) {
                    isResolved = true;
                    connection.removeListener('data', onData);
                    connection.removeListener('error', onError);
                    reject(new Error('Request timeout'));
                }
            }, this.timeout);

            const onData = (data: Buffer) => {
                responseBuffer += data.toString();
                const match = responseBuffer.match(/PROCESS_RESPONSE:(\{.*\})/);
                if (match && !isResolved) {
                    isResolved = true;
                    clearTimeout(timeout);
                    connection.removeListener('data', onData);
                    connection.removeListener('error', onError);

                    try {
                        const response: ProcessResponse = JSON.parse(match[1]);
                        resolve({
                            status: response.status,
                            message: response.message,
                            data: response.data
                        });
                    } catch (error) {
                        reject(new Error('Failed to parse response'));
                    }
                }
            };

            const onError = (error: Error) => {
                if (!isResolved) {
                    isResolved = true;
                    clearTimeout(timeout);
                    connection.removeListener('data', onData);
                    connection.removeListener('error', onError);
                    reject(error);
                }
            };

            connection.on('data', onData);
            connection.on('error', onError);

            // Enviar comando como JSON
            connection.write(JSON.stringify(command));
        });
    }

    private async createProcess(binary: string, args: string[]): Promise<ResponseEngine> {
        await this.initializeBinary();

        if (!this.binary) {
            throw new Error('Binary not initialized');
        }

        return new Promise<ResponseEngine>((resolve, reject) => {
            const child = spawn(this.binary![binary as keyof BinaryType], [...this.arguments, ...args]);

            let stdoutBuffer = '';
            let stderrBuffer = '';
            let isResolved = false;

            const timeoutId = setTimeout(() => {
                if (!isResolved) {
                    isResolved = true;
                    child.kill();
                    reject(new Error('Process timeout'));
                }
            }, this.timeout);

            const resolveOnce = (response: ResponseEngine) => {
                if (!isResolved) {
                    isResolved = true;
                    clearTimeout(timeoutId);
                    resolve(response);
                }
            };

            child.stdout.on('data', (data) => {
                stdoutBuffer += data.toString();

                const match = stdoutBuffer.match(/PROCESS_RESPONSE:(\{.*\})/);
                if (match) {
                    try {
                        const response: ProcessResponse = JSON.parse(match[1]);
                        resolveOnce({
                            status: response.status,
                            message: response.message,
                            data: response.data
                        });
                    } catch (error) {
                        resolveOnce({
                            status: 500,
                            message: 'Failed to parse response JSON',
                            data: null
                        });
                    }
                }
            });

            child.stderr.on('data', (data) => {
                stderrBuffer += data.toString();

                const match = stderrBuffer.match(/PROCESS_RESPONSE:(\{.*\})/);
                if (match) {
                    try {
                        const response: ProcessResponse = JSON.parse(match[1]);
                        resolveOnce({
                            status: response.status,
                            message: response.message,
                            data: response.data
                        });
                    } catch (error) {
                        resolveOnce({
                            status: 500,
                            message: 'Failed to parse response JSON',
                            data: null
                        });
                    }
                }
            });

            child.on('close', (code) => {
                clearTimeout(timeoutId);
                if (!isResolved) {
                    resolveOnce({
                        status: code === 0 ? 200 : 500,
                        message: code === 0 ? 'Process completed' : `Process exited with code ${code}`,
                        data: null
                    });
                }
            });

            child.on('error', (error) => {
                clearTimeout(timeoutId);
                if (!isResolved) {
                    resolveOnce({
                        status: 500,
                        message: `Process error: ${error.message}`,
                        data: null
                    });
                }
            });

            child.unref();
        });
    }

    async disconnect(): Promise<ResponseEngine> {
        // Cerrar conexión TCP persistente si existe
        const connection = globalTcpConnections.get(this.connectionId);
        if (connection && connection.readyState === 'open') {
            connection.write(JSON.stringify({ action: 'disconnect' }));
            connection.destroy();
            globalTcpConnections.delete(this.connectionId);
        }

        const serverInfo = globalTcpServers.get(this.connectionId);

        if (serverInfo && serverInfo.process && !serverInfo.process.killed) {
            serverInfo.process.kill();
            globalTcpServers.delete(this.connectionId);

            return {
                status: 200,
                message: 'TCP server and connections stopped',
                data: null
            };
        }

        return {
            status: 200,
            message: 'No TCP server to stop',
            data: null
        };
    }
}

export { QueryEngine }