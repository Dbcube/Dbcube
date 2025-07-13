import path from "path";
import { Binary } from "./Binary";
import { Config as ConfigClass } from './Config';
import { spawn } from "child_process";
import { ProcessResponse, ResponseEngine } from "../@types/Engine";

class Engine{
    private name: string;
    private config: any;
    private arguments: any;
    private binaryPath: string;
    private timeout: number;

    constructor(name: string, timeout = 30000){
        this.name = name; 
        this.config = this.setConfig(name);
        const binaryPath = Binary.get();
        this.binaryPath = path.resolve(__dirname, '../bin', binaryPath);
        this.arguments = this.setArguments();
        this.timeout = timeout;
    }

    setArguments(){
        let args = [];
        if(this.config.type=='sqlite'){
            args = [
                '--id', 'dbcube-'+this.name,
                '--database', this.config.config.DATABASE+".db",
                '--motor', this.config.type
            ];
        }else{
            args = [
                '--id', 'dbcube-'+this.name,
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

    setConfig(name: string){
        const configInstance = new ConfigClass();

        const configFilePath = path.resolve(process.cwd(), 'dbcube.config.js');
        const configFn = require(configFilePath);

        if (typeof configFn === 'function') {
            configFn(configInstance);
        } else {
            console.error('❌ El archivo dbcube.config.js no exporta una función.');
        }
        
        return configInstance.getDatabase(name);

    }

    getConfig(){
        return this.config;
    }

    async run(args: []){
        return new Promise<ResponseEngine>((resolve, reject) => {
            const child = spawn(this.binaryPath, [...this.arguments, ...args]);

            let stdoutBuffer = '';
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
                //console.log(stdoutBuffer)
                
                // Buscar respuesta JSON completa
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
                stdoutBuffer += data.toString();
                
                // Buscar respuesta JSON completa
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
}

export { Engine }