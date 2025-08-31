import * as vscode from 'vscode';

export class CubeDiagnosticsProvider {
    private diagnosticCollection: vscode.DiagnosticCollection;

    constructor() {
        this.diagnosticCollection = vscode.languages.createDiagnosticCollection('cube');
    }

    activate(context: vscode.ExtensionContext): vscode.Disposable {
        // Listen for document changes
        const documentChangeDisposable = vscode.workspace.onDidChangeTextDocument(event => {
            if (event.document.languageId === 'cube') {
                this.validateDocument(event.document);
            }
        });

        // Listen for document open
        const documentOpenDisposable = vscode.workspace.onDidOpenTextDocument(document => {
            if (document.languageId === 'cube') {
                this.validateDocument(document);
            }
        });

        // Listen for document close
        const documentCloseDisposable = vscode.workspace.onDidCloseTextDocument(document => {
            this.diagnosticCollection.delete(document.uri);
        });

        context.subscriptions.push(
            this.diagnosticCollection,
            documentChangeDisposable,
            documentOpenDisposable,
            documentCloseDisposable
        );

        return this.diagnosticCollection;
    }

    validateDocument(document: vscode.TextDocument): void {
        const diagnostics: vscode.Diagnostic[] = [];
        const text = document.getText();
        const lines = text.split('\n');

        for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
            const line = lines[lineIndex];
            
            // Only validate annotations for unknown ones
            this.validateUnknownAnnotations(line, lineIndex, diagnostics);
            
            // Validate data types
            this.validateDataTypes(line, lineIndex, diagnostics, document);
            
            // Validate column properties
            this.validateColumnProperties(text, lineIndex, diagnostics);
            
            // Validate @column() references
            this.validateColumnReferences(text, lineIndex, diagnostics);
            
            // Validate required properties in column definitions
            this.validateRequiredColumnProperties(text, lineIndex, diagnostics);
            
            // Validate property line endings
            this.validatePropertyLineEndings(text, lineIndex, diagnostics);
            
            // Simple brace ending validation
            this.validateBraceEndings(line, lineIndex, diagnostics);
            
            // Validate options array
            this.validateOptionsArray(text, lineIndex, diagnostics);
            
            // Validate general syntax
            this.validateGeneralSyntax(text, lineIndex, diagnostics);
            
            // Strict syntax validation - DISABLED to reduce false positives
            // this.validateStrictSyntax(text, lineIndex, diagnostics);
            
            // JavaScript validation inside arrow functions
            this.validateJavaScriptBlocks(text, lineIndex, diagnostics);
            
            // Validate foreign key objects
            this.validateForeignKeyObjects(text, lineIndex, diagnostics);
            
            // Validate defaultValue context
            this.validateDefaultValueContext(text, lineIndex, diagnostics);
            
            // Validate invalid text outside blocks - DISABLED due to false positives
            // this.validateInvalidText(text, lineIndex, diagnostics);
        }

        this.diagnosticCollection.set(document.uri, diagnostics);
    }

    private validateAnnotations(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for malformed annotations - but only if they appear to need parameters
        // Skip simple annotations like @database("name") and @table("name")
        const malformedAnnotations = /@(meta|columns|fields|dataset|beforeAdd|afterAdd|beforeUpdate|afterUpdate|beforeDelete|afterDelete|compute)\s*(?![({])/g;
        let match;
        while ((match = malformedAnnotations.exec(line)) !== null) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                `Annotation '${match[0]}' is missing opening parenthesis`,
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostics.push(diagnostic);
        }

    }

    private validateUnknownAnnotations(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for unknown annotations
        const knownAnnotations = [
            'database', 'table', 'meta', 'columns', 'fields', 'dataset',
            'beforeAdd', 'afterAdd', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete',
            'compute', 'column'
        ];

        const annotationRegex = /@(\w+)/g;
        let match;
        while ((match = annotationRegex.exec(line)) !== null) {
            if (!knownAnnotations.includes(match[1])) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                    `Unknown annotation '@${match[1]}'. Did you mean one of: ${knownAnnotations.join(', ')}?`,
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostic.source = 'cube';
                diagnostics.push(diagnostic);
            }
        }
    }
    
    private validateDataTypes(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[], document?: vscode.TextDocument): void {
        // Check for invalid data types
        const validTypes = ['varchar', 'int', 'string', 'text', 'boolean', 'date', 'datetime', 'timestamp', 'decimal', 'float', 'double', 'enum', 'json'];
        const typeRegex = /type:\s*["'](\w+)["']/g;
        
        let match;
        while ((match = typeRegex.exec(line)) !== null) {
            if (!validTypes.includes(match[1])) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                    `Invalid data type '${match[1]}'. Valid types are: ${validTypes.join(', ')}`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostics.push(diagnostic);
            }
        }

        // Check for varchar without length (but check multiline context)
        if (line.includes('type: "varchar"') && document) {
            // Check if length is defined in the next few lines
            const textLines = document.getText().split('\n');
            const hasLengthNearby = textLines.slice(lineIndex, Math.min(lineIndex + 5, textLines.length))
                .some(nextLine => nextLine.includes('length:'));
            
            if (!hasLengthNearby) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    'VARCHAR type requires a length specification',
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostic.source = 'cube';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateRequiredProperties(document: vscode.TextDocument, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const line = document.lineAt(lineIndex).text;
        
        // Check for required database annotation
        if (lineIndex === 0 && !line.includes('@database')) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(0, 0, 0, line.length),
                'Cube files should start with @database annotation',
                vscode.DiagnosticSeverity.Information
            );
            diagnostic.source = 'cube';
            diagnostics.push(diagnostic);
        }

        // Check for empty annotation parameters
        const emptyParamsRegex = /@\w+\(\s*\)/g;
        let match;
        while ((match = emptyParamsRegex.exec(line)) !== null) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                'Annotation has empty parameters',
                vscode.DiagnosticSeverity.Warning
            );
            diagnostic.source = 'cube';
            diagnostics.push(diagnostic);
        }

        // Validate trigger structure
        const triggerAnnotations = ['beforeAdd', 'afterAdd', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'];
        for (const trigger of triggerAnnotations) {
            if (line.includes(`@${trigger}`) && line.includes('{')) {
                // This is a simplified check - in a real implementation, you'd parse the entire block
                const requiredProps = ['name', 'function'];
                for (const prop of requiredProps) {
                    if (!document.getText().includes(`${prop}:`)) {
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(lineIndex, 0, lineIndex, line.length),
                            `Trigger annotation requires '${prop}' property`,
                            vscode.DiagnosticSeverity.Error
                        );
                        diagnostic.source = 'cube';
                        diagnostics.push(diagnostic);
                    }
                }
            }
        }
    }

    private validateColumnProperties(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Check if we're inside a @columns block
        let insideColumns = false;
        let columnsStartLine = -1;
        let columnsEndLine = -1;
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes('@columns')) {
                columnsStartLine = i;
                // Find the end of the @columns block
                let braceCount = 0;
                for (let j = i; j < lines.length; j++) {
                    const currentLine = lines[j];
                    braceCount += (currentLine.match(/\{/g) || []).length;
                    braceCount -= (currentLine.match(/\}/g) || []).length;
                    if (braceCount === 0 && j > i) {
                        columnsEndLine = j;
                        break;
                    }
                }
                break;
            }
        }
        
        // If current line is within @columns block
        if (columnsStartLine !== -1 && columnsEndLine !== -1 && lineIndex > columnsStartLine && lineIndex < columnsEndLine) {
            insideColumns = true;
        }
        
        if (insideColumns) {
            // Determine if we're inside a column definition (check indentation and context)
            let isInsideColumnDef = false;
            for (let i = lineIndex - 1; i >= columnsStartLine; i--) {
                const prevLine = lines[i];
                // Found start of column definition
                if (/^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*\{/.test(prevLine)) {
                    isInsideColumnDef = true;
                    break;
                } 
                // Found end of previous column definition or start of @columns
                else if (/^\s*\}[,;]?\s*$/.test(prevLine) || prevLine.includes('@columns')) {
                    break;
                }
            }
            
            // REMOVED INCORRECT FORMAT VALIDATION
            // This was causing false positives for valid property syntax like:
            // type: "varchar";
            // length: "255";
            // options: ["not null"];
            // These are all valid formats and should not be flagged as errors
            
            // Only validate property keys within column definitions (not column names themselves)
            const propertyKeyRegex = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/;
            const propMatch = propertyKeyRegex.exec(line);
            
            // Skip validation if it's a column definition line (ends with opening brace)
            const isColumnDefinition = /^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*\{/.test(line);
            
            // Check for incomplete property declarations - both inside and outside column definitions
            // Case 1: Property name without colon (e.g., "defaultV")
            const incompletePropertyRegex = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*$/;
            const incompleteMatch = incompletePropertyRegex.exec(line);
            
            if (incompleteMatch && !isColumnDefinition) {
                const propertyName = incompleteMatch[1];
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Incomplete property declaration '${propertyName}'. Expected format: ${propertyName}: value`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'incomplete-property';
                diagnostics.push(diagnostic);
                return;
            }
            
            // Case 2: Property with colon but no value (e.g., "defaultV:")
            const incompleteValueRegex = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*$/;
            const incompleteValueMatch = incompleteValueRegex.exec(line);
            
            if (incompleteValueMatch && !isColumnDefinition) {
                const propertyName = incompleteValueMatch[1];
                
                // Check if this is a valid property name
                const validProperties = ['type', 'length', 'options', 'value', 'defaultValue', 'foreign', 'enumValues', 'description'];
                if (!validProperties.includes(propertyName)) {
                    const diagnostic = new vscode.Diagnostic(
                        new vscode.Range(lineIndex, 0, lineIndex, line.length),
                        `Invalid property '${propertyName}'. Valid properties are: ${validProperties.join(', ')}`,
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostic.source = 'cube';
                    diagnostic.code = 'invalid-property';
                    diagnostics.push(diagnostic);
                    return;
                }
                
                // If it's a valid property but missing value
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Property '${propertyName}' is missing a value`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'missing-property-value';
                diagnostics.push(diagnostic);
                return;
            }
            
            // Check if we're inside a foreign key object
            const isInsideForeignKey = this.isInsideForeignKeyObject(text, lineIndex);
            
            // Validate property names and contexts
            if (propMatch && !isColumnDefinition && !isInsideForeignKey) {
                const propertyName = propMatch[1];
                const validProperties = ['type', 'length', 'options', 'value', 'defaultValue', 'foreign', 'enumValues', 'description'];
                
                // Check if property is valid
                if (!validProperties.includes(propertyName)) {
                    const diagnostic = new vscode.Diagnostic(
                        new vscode.Range(lineIndex, propMatch.index + propMatch[0].indexOf(propertyName), lineIndex, propMatch.index + propMatch[0].indexOf(propertyName) + propertyName.length),
                        `Invalid property '${propertyName}'. Valid properties are: ${validProperties.join(', ')}`,
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostic.source = 'cube';
                    diagnostic.code = 'invalid-property';
                    diagnostics.push(diagnostic);
                    return;
                }
                
                // Check if property is in correct context (inside column definition)
                if (!isInsideColumnDef) {
                    const diagnostic = new vscode.Diagnostic(
                        new vscode.Range(lineIndex, 0, lineIndex, line.length),
                        `Property '${propertyName}' can only be used inside a column definition. Move it inside a column block like 'columnName: { ${propertyName}: ... }'.`,
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostic.source = 'cube';
                    diagnostic.code = 'property-outside-column';
                    diagnostics.push(diagnostic);
                }
            }
        }
    }

    private validateColumnReferences(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Find all @column() references in the current line
        const columnReferenceRegex = /@column\(([a-zA-Z_][a-zA-Z0-9_]*)\)/g;
        let match;
        
        while ((match = columnReferenceRegex.exec(line)) !== null) {
            const referencedColumn = match[1];
            
            // Extract defined columns from @columns block
            const definedColumns = this.extractDefinedColumns(text);
            
            if (!definedColumns.includes(referencedColumn)) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                    `Column '${referencedColumn}' is not defined in @columns. Available columns: ${definedColumns.join(', ')}`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'undefined-column-reference';
                diagnostics.push(diagnostic);
            }
        }
    }

    private extractDefinedColumns(text: string): string[] {
        const columns: string[] = [];
        const lines = text.split('\n');
        
        // Find @columns block
        let insideColumns = false;
        let braceCount = 0;
        
        for (const line of lines) {
            if (line.includes('@columns')) {
                insideColumns = true;
                braceCount = 0;
            }
            
            if (insideColumns) {
                braceCount += (line.match(/\{/g) || []).length;
                braceCount -= (line.match(/\}/g) || []).length;
                
                // Look for column definitions (columnName: {)
                const columnDefMatch = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*\{/);
                if (columnDefMatch) {
                    columns.push(columnDefMatch[1]);
                }
                
                // End of @columns block
                if (braceCount === 0 && line.includes('}')) {
                    insideColumns = false;
                    break;
                }
            }
        }
        
        return columns;
    }

    private validateRequiredColumnProperties(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Check if current line is the closing of a column definition
        const columnEndRegex = /^\s*\}\s*;?\s*$/;
        if (columnEndRegex.test(line)) {
            // Find the start of this column definition by going backwards
            let columnStartLine = -1;
            let columnName = '';
            
            // Go backwards to find the matching opening brace
            for (let i = lineIndex - 1; i >= 0; i--) {
                const currentLine = lines[i];
                // Look for column definition pattern
                const columnDefMatch = currentLine.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*\{/);
                if (columnDefMatch) {
                    // Check if this opening brace matches our closing brace
                    // by counting braces between them
                    let openBraces = 0;
                    let closeBraces = 0;
                    
                    for (let j = i; j <= lineIndex; j++) {
                        const checkLine = lines[j];
                        openBraces += (checkLine.match(/\{/g) || []).length;
                        closeBraces += (checkLine.match(/\}/g) || []).length;
                    }
                    
                    // If braces are balanced, this is our column start
                    if (openBraces === closeBraces) {
                        columnStartLine = i;
                        columnName = columnDefMatch[1];
                        break;
                    }
                }
            }
            
            if (columnStartLine !== -1 && columnName) {
                // Check for duplicate properties and missing 'type'
                const propertyNames = new Map<string, number[]>(); // property name -> array of line numbers
                let hasType = false;
                
                for (let i = columnStartLine + 1; i < lineIndex; i++) {
                    const propLine = lines[i];
                    const propMatch = propLine.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:/);
                    
                    if (propMatch) {
                        const propName = propMatch[1];
                        
                        if (propName === 'type') {
                            hasType = true;
                        }
                        
                        // Track property names and their line numbers
                        if (!propertyNames.has(propName)) {
                            propertyNames.set(propName, []);
                        }
                        propertyNames.get(propName)!.push(i);
                    }
                }
                
                // Check for duplicate properties
                for (const [propName, lineNumbers] of propertyNames) {
                    if (lineNumbers.length > 1) {
                        // Mark all occurrences after the first as duplicates
                        for (let i = 1; i < lineNumbers.length; i++) {
                            const duplicateLineIndex = lineNumbers[i];
                            const diagnostic = new vscode.Diagnostic(
                                new vscode.Range(duplicateLineIndex, 0, duplicateLineIndex, lines[duplicateLineIndex].length),
                                `Duplicate property '${propName}' in column '${columnName}'. First defined at line ${lineNumbers[0] + 1}`,
                                vscode.DiagnosticSeverity.Error
                            );
                            diagnostic.source = 'cube';
                            diagnostic.code = 'duplicate-property';
                            diagnostics.push(diagnostic);
                        }
                    }
                }
                
                // Check for missing 'type' property (but skip 'foreign' and 'defaultValue' as they're not columns)
                if (!hasType && columnName !== 'foreign' && columnName !== 'defaultValue') {
                    const diagnostic = new vscode.Diagnostic(
                        new vscode.Range(columnStartLine, 0, lineIndex, line.length),
                        `Column '${columnName}' is missing required 'type' property`,
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostic.source = 'cube';
                    diagnostic.code = 'missing-required-type';
                    diagnostics.push(diagnostic);
                }
                
                // Check for comma ending instead of semicolon
                const commaEndMatch = line.match(/^\s*\}\s*,\s*$/);
                if (commaEndMatch) {
                    const diagnostic = new vscode.Diagnostic(
                        new vscode.Range(lineIndex, 0, lineIndex, line.length),
                        `Column definition must end with semicolon (;), not comma (,)`,
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostic.source = 'cube';
                    diagnostic.code = 'invalid-ending-comma';
                    diagnostics.push(diagnostic);
                }
            }
        }
    }

    private validatePropertyLineEndings(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Find if we're inside @columns block
        let insideColumns = false;
        let columnsStartLine = -1;
        let columnsEndLine = -1;
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes('@columns')) {
                columnsStartLine = i;
                // Find the end of the @columns block
                let braceCount = 0;
                for (let j = i; j < lines.length; j++) {
                    const currentLine = lines[j];
                    braceCount += (currentLine.match(/\{/g) || []).length;
                    braceCount -= (currentLine.match(/\}/g) || []).length;
                    if (braceCount === 0 && j > i) {
                        columnsEndLine = j;
                        break;
                    }
                }
                break;
            }
        }
        
        if (columnsStartLine !== -1 && columnsEndLine !== -1 && lineIndex > columnsStartLine && lineIndex < columnsEndLine) {
            insideColumns = true;
        }
        
        if (insideColumns) {
            // Check for properties ending with comma instead of semicolon
            const propertyCommaRegex = /^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*[^;]+,\s*$/;
            if (propertyCommaRegex.test(line)) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Properties must end with semicolon (;), not comma (,)`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'property-comma-ending';
                diagnostics.push(diagnostic);
                return;
            }
            
            // Check for properties missing semicolon (but not column definitions)
            const propertyRegex = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(.+?)\s*$/;
            const propertyMatch = propertyRegex.exec(line);
            
            if (propertyMatch) {
                const propertyName = propertyMatch[1];
                const propertyValue = propertyMatch[2].trim();
                
                // Skip column definitions (end with opening brace)
                if (propertyValue.endsWith('{')) {
                    return;
                }
                
                // Skip if already ends with semicolon
                if (propertyValue.endsWith(';')) {
                    return;
                }
                
                // Skip JavaScript contexts
                if (this.isInJavaScriptFunction(text, lineIndex)) {
                    return;
                }
                
                // Check if this is a valid property that should have semicolon
                const validProperties = ['type', 'length', 'options', 'value', 'defaultValue', 'foreign', 'enumValues', 'description'];
                if (validProperties.includes(propertyName)) {
                    const diagnostic = new vscode.Diagnostic(
                        new vscode.Range(lineIndex, 0, lineIndex, line.length),
                        `Property '${propertyName}' must end with semicolon (;). Add ';' at the end.`,
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostic.source = 'cube';
                    diagnostic.code = 'missing-semicolon';
                    diagnostics.push(diagnostic);
                }
            }
        }
    }

    private validateBraceEndings(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Very simple: if line contains } followed by anything that's not ;
        if (line.includes('}')) {
            const braceIndex = line.lastIndexOf('}');
            const afterBrace = line.substring(braceIndex + 1).trim();
            
            // Check if this might be inside a @compute block by looking for });
            const isComputeEnding = line.includes('});') || afterBrace === ');';
            
            // Check if this is JavaScript arrow function syntax (for triggers)
            const isArrowFunction = afterBrace.startsWith(')=>') || line.includes(')=>{');
            
            // Check if this is inside function definition (for triggers)
            const isFunctionContext = line.includes('function:') && (afterBrace.includes('=>') || afterBrace.includes(')=>'));
            
            if (isComputeEnding || isArrowFunction || isFunctionContext) {
                // This is likely @compute block ending or JavaScript function, allow it
                return;
            }
            
            // Allow only ; or empty for regular column definitions
            if (afterBrace !== '' && afterBrace !== ';') {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Invalid character '${afterBrace}' after closing brace. Must end with semicolon (;)`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'invalid-after-brace';
                diagnostics.push(diagnostic);
            } else if (afterBrace === '') {
                // Missing semicolon for regular column definitions
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Missing semicolon after closing brace`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'missing-semicolon-after-brace';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateOptionsArray(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Check if current line contains options array
        const optionsMatch = line.match(/^\s*options\s*:\s*\[(.*)\]\s*;?\s*$/);
        if (optionsMatch) {
            const optionsContent = optionsMatch[1].trim();
            
            // First check for invalid syntax (values without quotes)
            const invalidSyntaxMatch = optionsContent.match(/[^",\s]+(?![^"]*")/);
            if (invalidSyntaxMatch) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Invalid syntax '${invalidSyntaxMatch[0]}' in options array. All values must be quoted strings`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'invalid-options-syntax';
                diagnostics.push(diagnostic);
                return;
            }
            
            // Extract individual options from the array (including empty strings)
            const optionMatches = optionsContent.match(/"([^"]*)"/g);
            if (optionMatches) {
                // Define valid options
                const validOptions = [
                    "not null", "primary", "autoincrement", "unique", "zerofill", 
                    "index", "required", "unsigned"
                ];
                
                // Get the column type to validate compatibility
                const columnType = this.getColumnTypeForOptions(lines, lineIndex);
                
                // Validate each option
                optionMatches.forEach(optionMatch => {
                    const option = optionMatch.replace(/"/g, ''); // Remove quotes
                    
                    if (option.trim() === '') {
                        // Empty option
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(lineIndex, 0, lineIndex, line.length),
                            `Empty option found in options array. All options must have a value`,
                            vscode.DiagnosticSeverity.Error
                        );
                        diagnostic.source = 'cube';
                        diagnostic.code = 'empty-option';
                        diagnostics.push(diagnostic);
                    } else if (!validOptions.includes(option)) {
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(lineIndex, 0, lineIndex, line.length),
                            `Invalid option '${option}'. Valid options are: ${validOptions.join(', ')}`,
                            vscode.DiagnosticSeverity.Error
                        );
                        diagnostic.source = 'cube';
                        diagnostic.code = 'invalid-option';
                        diagnostics.push(diagnostic);
                    } else if (!this.isOptionCompatibleWithType(option, columnType)) {
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(lineIndex, 0, lineIndex, line.length),
                            `Option '${option}' is not compatible with type '${columnType}'`,
                            vscode.DiagnosticSeverity.Error
                        );
                        diagnostic.source = 'cube';
                        diagnostic.code = 'incompatible-option';
                        diagnostics.push(diagnostic);
                    }
                });
            }
        }
    }

    private getColumnTypeForOptions(lines: string[], optionsLineIndex: number): string {
        // Look backwards from options line to find the type
        for (let i = optionsLineIndex - 1; i >= 0; i--) {
            const line = lines[i];
            const typeMatch = line.match(/^\s*type\s*:\s*"([^"]+)"/);
            if (typeMatch) {
                return typeMatch[1];
            }
            // Stop if we hit another column definition
            if (/^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*\{/.test(line)) {
                break;
            }
        }
        return 'unknown';
    }

    private isOptionCompatibleWithType(option: string, type: string): boolean {
        // Define compatibility rules
        const compatibilityRules: { [key: string]: string[] } = {
            "zerofill": ["int", "decimal", "float", "double"],
            "unsigned": ["int", "decimal", "float", "double"],
            "autoincrement": ["int"],
            "primary": ["int", "varchar", "string"],
            "not null": ["int", "varchar", "string", "text", "boolean", "date", "datetime", "timestamp", "decimal", "float", "double"],
            "unique": ["int", "varchar", "string", "text"],
            "index": ["int", "varchar", "string", "text", "date", "datetime", "timestamp"],
            "required": ["int", "varchar", "string", "text", "boolean", "date", "datetime", "timestamp", "decimal", "float", "double"]
        };
        
        const compatibleTypes = compatibilityRules[option];
        if (!compatibleTypes) {
            return true; // If not in rules, allow it
        }
        
        return compatibleTypes.includes(type);
    }

    private validateGeneralSyntax(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Skip empty lines and comments
        if (line.trim() === '' || line.trim().startsWith('//')) {
            return;
        }
        
        // Check for file type annotations
        this.validateFileTypeAnnotations(line, lineIndex, diagnostics);
        
        // Check for stray words or invalid syntax
        this.validateStrayWords(line, lineIndex, diagnostics, text);
        
        // Validate array syntax
        this.validateArraySyntax(line, lineIndex, diagnostics);
        
        // Validate string values
        this.validateStringValues(line, lineIndex, diagnostics);
    }

    private validateFileTypeAnnotations(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Validate @database and @table annotations (string format)
        if (line.includes('@database') || line.includes('@table')) {
            const stringAnnotationRegex = /@(database|table)\s*\(\s*"([^"]*)"\s*\)/;
            if (!stringAnnotationRegex.test(line)) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Invalid annotation syntax. Expected format: @annotation("value")`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'invalid-annotation-syntax';
                diagnostics.push(diagnostic);
            }
        }
        
        // Validate @meta annotation (object format)
        if (line.includes('@meta')) {
            const metaObjectRegex = /@meta\s*\(\s*\{/;
            if (!metaObjectRegex.test(line)) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Invalid @meta syntax. Expected format: @meta({ ... })`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'invalid-meta-syntax';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateStrayWords(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[], text: string): void {
        // Check if we're inside @columns block
        const lines = text.split('\n');
        let insideColumns = false;
        let insideCompute = false;
        
        // Simple check for @columns context
        for (let i = Math.max(0, lineIndex - 10); i <= lineIndex; i++) {
            if (lines[i] && lines[i].includes('@columns')) {
                insideColumns = true;
            }
            if (lines[i] && lines[i].includes('@compute')) {
                insideCompute = true;
            }
        }
        
        // Skip validation inside @compute blocks (JavaScript code)
        if (insideCompute) {
            return;
        }
        
        if (insideColumns) {
            // Look for words that don't fit the expected patterns
            const validPatterns = [
                /^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*\{/, // column definition
                /^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*[^;]*;/, // property with value
                /^\s*\}/, // closing brace
                /^\s*$/, // empty line
                /^\s*\/\//, // comment
            ];
            
            const isValidPattern = validPatterns.some(pattern => pattern.test(line));
            
            if (!isValidPattern && line.trim() !== '') {
                // Check for common invalid patterns
                const strayWordMatch = line.match(/^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*$/);
                if (strayWordMatch) {
                    const diagnostic = new vscode.Diagnostic(
                        new vscode.Range(lineIndex, 0, lineIndex, line.length),
                        `Unexpected identifier '${strayWordMatch[1]}'. Expected property definition like 'property: value;'`,
                        vscode.DiagnosticSeverity.Error
                    );
                    diagnostic.source = 'cube';
                    diagnostic.code = 'stray-identifier';
                    diagnostics.push(diagnostic);
                }
            }
        }
    }

    private validateArraySyntax(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for array syntax issues
        const arrayPattern = /\[([^\]]*)\]/;
        const arrayMatch = arrayPattern.exec(line);
        
        if (arrayMatch && !line.includes('@compute')) {
            const arrayContent = arrayMatch[1];
            
            // Check for invalid array elements (not quoted strings)
            const invalidElements = arrayContent.match(/[^",\s][^",]*(?![^"]*")/g);
            if (invalidElements) {
                invalidElements.forEach(element => {
                    if (element.trim() !== '') {
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(lineIndex, 0, lineIndex, line.length),
                            `Invalid array element '${element.trim()}'. Array elements must be quoted strings`,
                            vscode.DiagnosticSeverity.Error
                        );
                        diagnostic.source = 'cube';
                        diagnostic.code = 'invalid-array-element';
                        diagnostics.push(diagnostic);
                    }
                });
            }
        }
    }

    private validateStringValues(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for mismatched quotes
        const quotes = line.match(/["']/g);
        if (quotes && quotes.length % 2 !== 0) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, 0, lineIndex, line.length),
                `Mismatched quotes detected`,
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostic.code = 'mismatched-quotes';
            diagnostics.push(diagnostic);
        }
    }

    private validateStrictSyntax(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Skip empty lines and comments
        if (line.trim() === '' || line.trim().startsWith('//')) {
            return;
        }
        
        // Validate missing semicolons in property definitions
        this.validateMissingSemicolons(line, lineIndex, diagnostics, text);
        
        // Validate unmatched brackets and parentheses
        this.validateBracketMatching(text, lineIndex, diagnostics);
        
        // Validate annotation blocks
        this.validateAnnotationBlocks(text, lineIndex, diagnostics);
        
        // Validate array completeness
        this.validateArrayCompleteness(line, lineIndex, diagnostics);
    }

    private validateMissingSemicolons(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[], text: string): void {
        // Skip JavaScript contexts
        if (this.isJavaScriptContext(text, lineIndex)) {
            return;
        }
        
        // Check for property definitions that should end with semicolon
        const propertyPattern = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*"[^"]*"\s*$/;
        if (propertyPattern.test(line)) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, 0, lineIndex, line.length),
                `Missing semicolon. Property definitions must end with semicolon (;)`,
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostic.code = 'missing-property-semicolon';
            diagnostics.push(diagnostic);
        }
    }

    private validateBracketMatching(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Check for unmatched array brackets
        const arrayStartPattern = /^\s*[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*\[/;
        if (arrayStartPattern.test(line)) {
            // Check if array is properly closed
            let hasClosingBracket = false;
            let hasSemicolon = false;
            
            // Look for closing bracket in current line or next lines
            for (let i = lineIndex; i < Math.min(lineIndex + 5, lines.length); i++) {
                const checkLine = lines[i];
                if (checkLine.includes(']')) {
                    hasClosingBracket = true;
                    // Check if it ends with semicolon
                    if (checkLine.match(/\]\s*;/)) {
                        hasSemicolon = true;
                    }
                    break;
                }
            }
            
            if (!hasClosingBracket) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Unclosed array bracket. Arrays must be properly closed with ]`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'unclosed-array';
                diagnostics.push(diagnostic);
            } else if (!hasSemicolon) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Array must end with semicolon after closing bracket (];)`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'array-missing-semicolon';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateAnnotationBlocks(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Check for annotation blocks that should end with semicolon
        const annotationPatterns = [
            /@beforeAdd\s*\(/,
            /@afterAdd\s*\(/,
            /@beforeUpdate\s*\(/,
            /@afterUpdate\s*\(/,
            /@beforeDelete\s*\(/,
            /@afterDelete\s*\(/,
            /@meta\s*\(/,
            /@columns\s*\(/
        ];
        
        for (const pattern of annotationPatterns) {
            if (pattern.test(line)) {
                // Find the end of this annotation block
                let braceCount = 0;
                let blockEndLine = -1;
                
                for (let i = lineIndex; i < lines.length; i++) {
                    const currentLine = lines[i];
                    braceCount += (currentLine.match(/\{/g) || []).length;
                    braceCount -= (currentLine.match(/\}/g) || []).length;
                    
                    if (braceCount === 0 && i > lineIndex) {
                        blockEndLine = i;
                        break;
                    }
                }
                
                if (blockEndLine !== -1) {
                    const endLine = lines[blockEndLine];
                    if (!endLine.includes(';')) {
                        const diagnostic = new vscode.Diagnostic(
                            new vscode.Range(blockEndLine, 0, blockEndLine, endLine.length),
                            `Annotation block must end with semicolon. Expected }); at end of block`,
                            vscode.DiagnosticSeverity.Error
                        );
                        diagnostic.source = 'cube';
                        diagnostic.code = 'annotation-missing-semicolon';
                        diagnostics.push(diagnostic);
                    }
                }
                break;
            }
        }
    }

    private validateArrayCompleteness(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for arrays that start but don't end properly
        if (line.includes('[') && !line.includes(']')) {
            // Array starts but doesn't close on same line - this might be incomplete
            const openBrackets = (line.match(/\[/g) || []).length;
            const closeBrackets = (line.match(/\]/g) || []).length;
            
            if (openBrackets > closeBrackets) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `Incomplete array definition. Arrays must be completed on the same line or properly structured`,
                    vscode.DiagnosticSeverity.Warning
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'incomplete-array';
                diagnostics.push(diagnostic);
            }
        }
    }

    private isJavaScriptContext(text: string, lineIndex: number): boolean {
        // Use the same logic as isInJavaScriptFunction for consistency
        return this.isInJavaScriptFunction(text, lineIndex);
    }

    private validateJavaScriptBlocks(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Skip if not in JavaScript context
        if (!this.isInJavaScriptFunction(text, lineIndex)) {
            return;
        }
        
        // Validate JavaScript syntax
        this.validateJavaScriptSyntax(line, lineIndex, diagnostics, text);
        
        // Validate @column decorator usage
        this.validateColumnDecorators(line, lineIndex, diagnostics, text);
    }

    private isInJavaScriptFunction(text: string, lineIndex: number): boolean {
        const lines = text.split('\n');
        let jsStartLine = -1;
        let jsEndLine = -1;
        
        // Find JavaScript block boundaries
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            
            // Look for start of JavaScript blocks
            if ((line.includes('value: @compute(()=>{') || 
                 line.includes('function:') && line.includes(')=>{')) && 
                 jsStartLine === -1) {
                jsStartLine = i;
                
                // Find the end of this JavaScript block
                let braceCount = 1; // Start with 1 because we found the opening brace
                for (let j = i + 1; j < lines.length; j++) {
                    const currentLine = lines[j];
                    braceCount += (currentLine.match(/\{/g) || []).length;
                    braceCount -= (currentLine.match(/\}/g) || []).length;
                    
                    if (braceCount === 0) {
                        jsEndLine = j;
                        break;
                    }
                }
                
                // Check if current line is within this JavaScript block
                if (lineIndex > jsStartLine && lineIndex < jsEndLine) {
                    return true;
                }
                
                // Reset for next potential JS block
                jsStartLine = -1;
                jsEndLine = -1;
            }
        }
        
        return false;
    }

    private validateJavaScriptSyntax(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[], text: string): void {
        const trimmedLine = line.trim();
        
        // Skip empty lines and single brace lines
        if (trimmedLine === '' || trimmedLine === '}' || trimmedLine === '});') {
            return;
        }
        
        // Skip lines with only @column decorators
        if (/^\s*@column\([^)]+\)/.test(trimmedLine)) {
            return;
        }
        
        // Validate JavaScript statement endings
        this.validateJavaScriptStatements(line, lineIndex, diagnostics);
        
        // Validate JavaScript variable declarations
        this.validateJavaScriptVariables(line, lineIndex, diagnostics);
        
        // Validate JavaScript function calls
        this.validateJavaScriptFunctionCalls(line, lineIndex, diagnostics);
    }

    private validateJavaScriptStatements(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const trimmedLine = line.trim();
        
        // Skip if line already ends with semicolon
        if (trimmedLine.endsWith(';')) {
            return;
        }
        
        // Skip if line ends with opening brace (arrow functions, etc.)
        if (trimmedLine.endsWith('{') || trimmedLine.endsWith('}')) {
            return;
        }
        
        // JavaScript statements that should end with semicolon (but currently don't)
        const jsStatementPatterns = [
            /^\s*const\s+\w+\s*=.*[^;{}]\s*$/,         // const declarations
            /^\s*let\s+\w+\s*=.*[^;{}]\s*$/,           // let declarations  
            /^\s*var\s+\w+\s*=.*[^;{}]\s*$/,           // var declarations
            /^\s*console\.\w+\([^)]*\)\s*$/,           // console calls
            /^\s*return\s+[^;{}]+\s*$/                 // return statements
        ];
        
        for (const pattern of jsStatementPatterns) {
            if (pattern.test(line)) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `JavaScript statement must end with semicolon (;)`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'js-missing-semicolon';
                diagnostics.push(diagnostic);
                break;
            }
        }
    }

    private validateJavaScriptVariables(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Check for invalid variable names
        const varDeclarationPattern = /^\s*(const|let|var)\s+(\w+)/;
        const match = varDeclarationPattern.exec(line);
        
        if (match) {
            const varName = match[2];
            
            // Check for reserved JavaScript keywords
            const reservedWords = ['break', 'case', 'catch', 'class', 'continue', 'debugger', 'defaultValue', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'return', 'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield'];
            
            if (reservedWords.includes(varName)) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, 0, lineIndex, line.length),
                    `'${varName}' is a reserved JavaScript keyword and cannot be used as a variable name`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'js-reserved-keyword';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateJavaScriptFunctionCalls(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        // Skip parentheses validation for @compute and arrow function lines
        if (line.includes('@compute') || line.includes(')=>{') || line.includes('function:')) {
            return;
        }
        
        // Check for unmatched parentheses in function calls (excluding @column decorators)
        const lineWithoutDecorators = line.replace(/@column\([^)]*\)/g, '');
        const parenCount = (lineWithoutDecorators.match(/\(/g) || []).length - (lineWithoutDecorators.match(/\)/g) || []).length;
        
        if (parenCount !== 0) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, 0, lineIndex, line.length),
                `Unmatched parentheses in JavaScript expression`,
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostic.code = 'js-unmatched-parentheses';
            diagnostics.push(diagnostic);
        }
    }

    private validateColumnDecorators(line: string, lineIndex: number, diagnostics: vscode.Diagnostic[], text: string): void {
        // Find all @column() usage in the line
        const columnDecoratorPattern = /@column\(([^)]+)\)/g;
        let match;
        
        while ((match = columnDecoratorPattern.exec(line)) !== null) {
            const columnRef = match[1];
            
            // Extract defined columns from @columns block
            const definedColumns = this.extractDefinedColumns(text);
            
            if (!definedColumns.includes(columnRef)) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, match.index, lineIndex, match.index + match[0].length),
                    `Column '${columnRef}' is not defined in @columns. Available columns: ${definedColumns.join(', ')}`,
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'undefined-column-reference';
                diagnostics.push(diagnostic);
            }
        }
    }

    private validateForeignKeyObjects(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Check if line contains foreign key definition start
        const foreignKeyStart = /(\s*)(foreign)\s*:\s*\{/g;
        let match = foreignKeyStart.exec(line);
        
        if (match) {
            const startPos = match.index + match[1].length;
            
            // Find the end of the foreign object (could be on same line or next lines)
            let endLineIndex = lineIndex;
            let braceCount = 1;
            let currentIndex = match.index + match[0].length;
            
            // Count braces to find the end of the object
            for (let i = currentIndex; i < line.length; i++) {
                if (line[i] === '{') braceCount++;
                if (line[i] === '}') braceCount--;
                if (braceCount === 0) {
                    break;
                }
            }
            
            // If object spans multiple lines
            if (braceCount > 0) {
                for (let i = lineIndex + 1; i < lines.length && braceCount > 0; i++) {
                    endLineIndex = i;
                    for (let j = 0; j < lines[i].length; j++) {
                        if (lines[i][j] === '{') braceCount++;
                        if (lines[i][j] === '}') braceCount--;
                        if (braceCount === 0) break;
                    }
                }
            }
            
            // Extract foreign object content
            let foreignContent = '';
            if (lineIndex === endLineIndex) {
                // Single line foreign object
                const objectStart = line.indexOf('{', match.index);
                const objectEnd = line.lastIndexOf('}');
                if (objectStart !== -1 && objectEnd !== -1) {
                    foreignContent = line.substring(objectStart + 1, objectEnd);
                }
            } else {
                // Multi-line foreign object
                foreignContent = line.substring(line.indexOf('{', match.index) + 1);
                for (let i = lineIndex + 1; i <= endLineIndex; i++) {
                    if (i === endLineIndex) {
                        const closingBrace = lines[i].indexOf('}');
                        if (closingBrace !== -1) {
                            foreignContent += lines[i].substring(0, closingBrace);
                        }
                    } else {
                        foreignContent += lines[i];
                    }
                }
            }
            
            // Validate foreign object content
            const hasTable = /table\s*:\s*["'][^"']+["']/.test(foreignContent);
            const hasColumn = /column\s*:\s*["'][^"']+["']/.test(foreignContent);
            
            if (!hasTable) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, startPos, lineIndex, startPos + 'foreign'.length),
                    "Foreign key object is missing required 'table' property",
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'missing-foreign-table';
                diagnostics.push(diagnostic);
            }
            
            if (!hasColumn) {
                const diagnostic = new vscode.Diagnostic(
                    new vscode.Range(lineIndex, startPos, lineIndex, startPos + 'foreign'.length),
                    "Foreign key object is missing required 'column' property",
                    vscode.DiagnosticSeverity.Error
                );
                diagnostic.source = 'cube';
                diagnostic.code = 'missing-foreign-column';
                diagnostics.push(diagnostic);
            }
        }
    }

    private isInsideForeignKeyObject(text: string, lineIndex: number): boolean {
        const lines = text.split('\n');
        
        // Look backwards from current line to find if we're inside a foreign object
        for (let i = lineIndex; i >= 0; i--) {
            const line = lines[i];
            
            // If we find a foreign: { on this line or above
            if (/foreign\s*:\s*\{/.test(line)) {
                // Count braces from the foreign line to current line to see if we're inside
                let braceCount = 0;
                
                // Start from the foreign line
                for (let j = i; j <= lineIndex; j++) {
                    const currentLine = lines[j];
                    
                    // Count opening braces
                    const openBraces = (currentLine.match(/\{/g) || []).length;
                    // Count closing braces
                    const closeBraces = (currentLine.match(/\}/g) || []).length;
                    
                    braceCount += openBraces - closeBraces;
                    
                    // If we've closed all braces, we're outside the foreign object
                    if (braceCount === 0 && j > i) {
                        return false;
                    }
                }
                
                // If we still have open braces, we're inside the foreign object
                return braceCount > 0;
            }
            
            // If we find a closing brace before finding a foreign declaration,
            // we're not inside a foreign object
            if (line.trim() === '}' || line.includes('};')) {
                break;
            }
        }
        
        return false;
    }

    private validateInvalidText(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex].trim();
        
        // Skip empty lines and comments
        if (line === '' || line.startsWith('//')) {
            return;
        }
        
        // Check if we're inside any valid block
        const isInsideValidBlock = this.isInsideAnyBlock(text, lineIndex);
        if (isInsideValidBlock) {
            return;
        }
        
        // Valid patterns outside blocks
        const validOutsidePatterns = [
            /^@\w+/, // annotations like @database, @columns, etc.
            /^\s*\}\s*\)\s*;\s*$/, // closing blocks like });
            /^\s*\}\s*;\s*$/, // closing with semicolon like };
            /^\s*\}\s*$/, // just closing brace
        ];
        
        // Check if line matches any valid pattern
        const isValidPattern = validOutsidePatterns.some(pattern => pattern.test(line));
        
        if (!isValidPattern) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, 0, lineIndex, lines[lineIndex].length),
                `Invalid syntax: '${line}'. This text doesn't match any valid .cube pattern.`,
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostic.code = 'invalid-text';
            diagnostics.push(diagnostic);
        }
    }

    private isInsideAnyBlock(text: string, lineIndex: number): boolean {
        const lines = text.split('\n');
        let braceCount = 0;
        let insideBlock = false;
        
        // Go backwards to find if we're inside any block
        for (let i = 0; i <= lineIndex; i++) {
            const line = lines[i];
            
            // Check for block starts
            if (line.includes('@columns') || line.includes('@meta') || line.includes('@dataset') || 
                line.includes('@beforeAdd') || line.includes('@afterAdd') || 
                line.includes('@beforeUpdate') || line.includes('@afterUpdate') || 
                line.includes('@beforeDelete') || line.includes('@afterDelete')) {
                insideBlock = true;
            }
            
            // Count braces
            braceCount += (line.match(/\{/g) || []).length;
            braceCount -= (line.match(/\}/g) || []).length;
            
            // If we've closed all braces, we're outside blocks
            if (braceCount === 0 && i > 0) {
                insideBlock = false;
            }
        }
        
        return insideBlock && braceCount > 0;
    }

    private validateDefaultValueContext(text: string, lineIndex: number, diagnostics: vscode.Diagnostic[]): void {
        const lines = text.split('\n');
        const line = lines[lineIndex];
        
        // Check if line contains defaultValue
        const defaultValueMatch = /^\s*(defaultValue)\s*:\s*/.exec(line);
        if (!defaultValueMatch) {
            return;
        }
        
        // Check if we're inside a valid column definition
        const isInsideColumn = this.isInsideColumnDefinition(text, lineIndex);
        
        if (!isInsideColumn) {
            const diagnostic = new vscode.Diagnostic(
                new vscode.Range(lineIndex, 0, lineIndex, line.length),
                `Property 'defaultValue' can only be used inside a column definition. Move it inside a column block like 'columnName: { defaultValue: ... }'.`,
                vscode.DiagnosticSeverity.Error
            );
            diagnostic.source = 'cube';
            diagnostic.code = 'defaultvalue-outside-column';
            diagnostics.push(diagnostic);
        }
    }

    private isInsideColumnDefinition(text: string, lineIndex: number): boolean {
        const lines = text.split('\n');
        
        // Find the @columns block boundaries
        let columnsStart = -1;
        let columnsEnd = -1;
        
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].includes('@columns') && columnsStart === -1) {
                columnsStart = i;
                
                // Find the end of @columns block
                let braceCount = 0;
                for (let j = i; j < lines.length; j++) {
                    braceCount += (lines[j].match(/\{/g) || []).length;
                    braceCount -= (lines[j].match(/\}/g) || []).length;
                    if (braceCount === 0 && j > i) {
                        columnsEnd = j;
                        break;
                    }
                }
                break;
            }
        }
        
        // If not inside @columns block, return false
        if (columnsStart === -1 || columnsEnd === -1 || lineIndex <= columnsStart || lineIndex >= columnsEnd) {
            return false;
        }
        
        // Now check if we're inside a specific column definition
        // Look backwards from current line to find column definition start
        for (let i = lineIndex - 1; i > columnsStart; i--) {
            const line = lines[i];
            
            // Found a column definition pattern (name: {)
            const columnPattern = /^\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*\{\s*$/;
            if (columnPattern.test(line)) {
                // Check if this column definition is still open (no closing brace yet)
                let braceCount = 1; // Start with 1 for the opening brace we found
                
                for (let j = i + 1; j <= lineIndex; j++) {
                    braceCount += (lines[j].match(/\{/g) || []).length;
                    braceCount -= (lines[j].match(/\}/g) || []).length;
                    
                    // If braces are balanced before reaching current line, we're outside
                    if (braceCount === 0 && j < lineIndex) {
                        return false;
                    }
                }
                
                // If we still have open braces, we're inside this column definition
                return braceCount > 0;
            }
            
            // If we hit a closing brace without finding column def, we're between columns
            if (/^\s*\}\s*;?\s*$/.test(line)) {
                return false;
            }
        }
        
        // If we didn't find any column definition, we're directly inside @columns (invalid)
        return false;
    }
}