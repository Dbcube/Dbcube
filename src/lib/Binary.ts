import { BinaryType } from "../@types/Binary";
import { Arquitecture } from "./Arquitecture"

class Binary{
    static get(): BinaryType{
        const arch = new Arquitecture();
        const platform = arch.getPlatform(); 
        const architecture = arch.getArchitecture(); 
        switch(platform){
            case "windows":
                if(architecture=="x86_64"){
                    return {
                        query_engine: "query-engine-windows-x64.exe",
                        schema_engine: "schema-engine-windows-x64.exe"
                    };
                }
                break;
        }
        return {
            query_engine: "",
            schema_engine: ""
        };
    }
}

export { Binary }