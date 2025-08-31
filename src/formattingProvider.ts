import * as vscode from 'vscode';

export class CubeFormattingProvider implements vscode.DocumentFormattingEditProvider {
    
    provideDocumentFormattingEdits(
        document: vscode.TextDocument,
        options: vscode.FormattingOptions,
        token: vscode.CancellationToken
    ): vscode.ProviderResult<vscode.TextEdit[]> {
        
        const edits: vscode.TextEdit[] = [];
        const text = document.getText();
        const lines = text.split('\n');
        
        let indentLevel = 0;
        const indentString = options.insertSpaces ? ' '.repeat(options.tabSize) : '\t';
        
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmedLine = line.trim();
            
            // Skip empty lines
            if (trimmedLine === '') {
                continue;
            }
            
            // Calculate indent level for current line
            const currentIndent = this.calculateCurrentIndentLevel(trimmedLine, indentLevel);
            const expectedIndent = indentString.repeat(currentIndent);
            
            // Auto-add semicolons to properties that need them
            let formattedLine = this.addMissingSemicolon(trimmedLine);
            
            // Check if line needs reformatting
            const expectedText = expectedIndent + formattedLine;
            if (line !== expectedText) {
                const range = new vscode.Range(i, 0, i, line.length);
                edits.push(vscode.TextEdit.replace(range, expectedText));
            }
            
            // Update indent level for next line
            indentLevel = this.calculateNextIndentLevel(trimmedLine, currentIndent);
        }
        
        return edits;
    }
    
    private calculateCurrentIndentLevel(line: string, previousLevel: number): number {
        const trimmed = line.trim();
        
        // Closing brackets should be at reduced indent
        if (this.isClosingBracket(trimmed)) {
            return Math.max(0, previousLevel - 1);
        }
        
        return previousLevel;
    }
    
    private calculateNextIndentLevel(line: string, currentLevel: number): number {
        const trimmed = line.trim();
        
        // Increase indent after opening brackets
        if (this.shouldIncreaseIndent(trimmed)) {
            return currentLevel + 1;
        }
        
        // Decrease indent after closing brackets
        if (this.isClosingBracket(trimmed)) {
            return currentLevel; // Already decreased for current line, maintain for next
        }
        
        return currentLevel;
    }
    
    private shouldIncreaseIndent(line: string): boolean {
        const trimmed = line.trim();
        
        // Standard opening brackets
        if (trimmed.endsWith('{') && !trimmed.endsWith('});')) {
            return true;
        }
        
        // @compute blocks - both formats
        if (trimmed.includes('@compute(()=>{') || trimmed.includes('@compute(() => {')) {
            return true;
        }
        
        // Other decorator blocks
        if (trimmed.match(/@(meta|columns)\s*\(\s*\{\s*$/)) {
            return true;
        }
        
        // @dataset special case - increases indent after opening (
        if (trimmed.includes('@dataset') && trimmed.endsWith('(')) {
            return true;
        }
        
        // Arrow functions
        if (trimmed.endsWith('=> {')) {
            return true;
        }
        
        // Object/array definitions that end with opening bracket
        if (trimmed.match(/.*:\s*\{\s*$/)) {
            return true;
        }
        
        return false;
    }
    
    private isClosingBracket(line: string): boolean {
        const trimmed = line.trim();
        
        // Various closing bracket patterns
        return trimmed === '}' || 
               trimmed === '};' || 
               trimmed === '});' || 
               trimmed === ');' ||
               trimmed.startsWith('}') ||
               trimmed.startsWith('});') ||
               trimmed.startsWith(');') ||
               trimmed.match(/^\s*\}\s*;?\s*$/) !== null ||
               trimmed.match(/^\s*\)\s*;?\s*$/) !== null;
    }
    
    private addMissingSemicolon(line: string): string {
        const trimmed = line.trim();
        
        // Skip empty lines, comments, and lines that already end with semicolon
        if (trimmed === '' || trimmed.startsWith('//') || trimmed.endsWith(';')) {
            return trimmed;
        }
        
        // Skip closing brackets
        if (this.isClosingBracket(trimmed)) {
            return trimmed;
        }
        
        // Skip column definitions (end with opening brace)
        if (trimmed.endsWith('{')) {
            return trimmed;
        }
        
        // Skip annotations
        if (trimmed.startsWith('@')) {
            return trimmed;
        }
        
        // Check if this is a property that needs semicolon
        const propertyPattern = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(.+)$/;
        const match = propertyPattern.exec(trimmed);
        
        if (match) {
            const propertyName = match[1];
            const propertyValue = match[2];
            
            // Valid properties that should have semicolons
            const validProperties = ['type', 'length', 'options', 'value', 'defaultValue', 'foreign', 'enumValues', 'description', 'name'];
            
            if (validProperties.includes(propertyName) && !propertyValue.endsWith(';')) {
                return trimmed + ';';
            }
        }
        
        return trimmed;
    }
}