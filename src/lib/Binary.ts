import { Arquitecture } from "./Arquitecture"

class Binary{
    static get(){
        const arch = new Arquitecture();
        const platform = arch.getPlatform(); 
        const architecture = arch.getArchitecture(); 
        switch(platform){
            case "windows":
                if(architecture=="x86_64"){
                    return "query-engine-windows-x64.exe";
                }
                break;
        }
        return "";
    }
}

export { Binary }