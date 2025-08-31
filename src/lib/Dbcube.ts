import { Config } from '@dbcube/core';
import { Database } from '@dbcube/query-builder';
import FileUtils from './FileUtils';
import path from 'path';

export class Dbcube {
    private static instance: Dbcube;
    private configPath!: string;
    private config: any;
    private databases!: Record<string, any>;
    private initialized!: boolean;


    constructor() {
        if (Dbcube.instance) {
            return Dbcube.instance;
        }
        this.configPath = path.join(process.cwd(), 'dbcube.config.js');
        this.config = new Config();
        this.databases = {};
        this.initialized = false;

        Dbcube.instance = this;
    }

    async loadConfig() {
        const exists = await FileUtils.fileExists(this.configPath);
        exists ?? console.log('❌ Dont exists config file, please create a dbcube.config.js file');
    }


    async init(configCreate: { databaseName?: string; motor?: string; configAnswers?: any } = {}) {
        if (this.initialized) return;
        await this.loadConfig();
        const config = require(this.configPath);
        
        config(this.config);
        const databases = Object.keys(this.config.getAllDatabases());
        
        for (const database of databases) {
            this.databases[database] = new Database(database);
        }
        if(configCreate.databaseName){
            this.databases[configCreate.databaseName] = new Database(configCreate.databaseName);
        }
    }

    database(databaseName: string){
        return this.databases[databaseName];
    }
}

export default Dbcube;