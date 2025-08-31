# Cube Language Support for VS Code

A comprehensive VS Code extension for `.cube` files providing advanced autocompletion, syntax validation, syntax highlighting, intelligent formatting, and comprehensive language support.

## 🚀 Key Features

### ✨ Intelligent Code Completion

- **Context-Aware Autocompletion**: Analyzes your current position in the code and suggests the most relevant options
- **Smart Code Snippets**: Complete templates for tables, seeders, triggers, and more
- **Annotation Autocompletion**: Automatic completion for all available `@` annotations
- **Data Type Suggestions**: Automatic suggestions for data types and their properties
- **Column Options**: Autocompletion for column constraints and options
- **JavaScript Functions**: Full autocompletion within JavaScript blocks
- **Default Values**: Suggestions for common field values
- **Foreign Key Support**: Intelligent completion for foreign key relationships
- **Enum Type Support**: Autocompletion for enum values and JSON types

### 🎯 Core Language Features

#### Supported Annotations

- `@database` - Define database connection
- `@table` - Reference target table
- `@meta` - Table metadata and information
- `@columns` - Define column structure
- `@fields` - Fields for seeder data
- `@dataset` - Data for seeding operations
- `@beforeAdd` / `@afterAdd` - Insert triggers
- `@beforeUpdate` / `@afterUpdate` - Update triggers
- `@beforeDelete` / `@afterDelete` - Delete triggers
- `@compute` - Computed fields with dynamic values
- `@column` - Column references in computed fields

#### Supported Data Types

- **String Types**: `varchar`, `string`, `text`
- **Numeric Types**: `int`, `decimal`, `float`, `double`
- **Date/Time Types**: `date`, `datetime`, `timestamp`
- **Other Types**: `boolean`, `json`, `enum`, `blob`

#### Column Options & Constraints

- **Primary Keys**: `primary`, `autoincrement`
- **Null Handling**: `not null`, `null`
- **Uniqueness**: `unique`, `index`
- **Numeric Options**: `unsigned`, `zerofill`
- **Relationships**: Foreign key objects with `table` and `column` properties
- **Default Values**: `defaultValue` for any column type
- **Enum Values**: `enumValues` for enum type columns

### 🔍 Advanced Validation & Diagnostics

The extension provides comprehensive syntax validation that detects:

#### Syntax Errors
- Invalid annotation names and structures
- Malformed property declarations
- Missing required properties (like `type` in column definitions)
- Incorrect property contexts (e.g., `defaultValue` outside column definitions)
- Invalid data types and incompatible options
- Missing semicolons after property declarations

#### Semantic Validation
- Unknown column references in `@column()` decorators
- Duplicate property names within column definitions
- Type-option compatibility (e.g., `unsigned` only works with numeric types)
- Foreign key object validation (requires both `table` and `column` properties)
- JavaScript syntax validation within `@compute` blocks
- Context-aware property validation

#### Real-time Feedback
- **Error Highlighting**: Red underlines for syntax errors
- **Warning Messages**: Yellow underlines for potential issues
- **Information Messages**: Blue underlines for suggestions
- **Hover Information**: Detailed error descriptions and fix suggestions

### 📝 Comprehensive Code Snippets

#### Table Templates
- `table-template` - Complete table structure with common columns
- `table-basic` - Basic table with ID and timestamps
- `table-user` - User table template with authentication fields

#### Column Types
- `pk-column` - Primary key column (int, autoincrement)
- `varchar-column` - VARCHAR column with customizable length
- `text-column` - Text column for long content
- `timestamp-columns` - Created/updated timestamp pair
- `fk-column` - Foreign key column with relationship
- `enum-column` - Enum column with predefined values
- `json-column` - JSON column for structured data
- `computed-column` - Column with @compute function

#### Seeder Templates
- `seeder-template` - Complete seeder structure
- `seeder-basic` - Basic seeder with fields and dataset
- `batch-seeder` - Large dataset seeder template

#### Trigger Templates
- `before-add` - Before insert trigger with validation
- `after-add` - After insert trigger with logging
- `before-update` - Before update trigger with change tracking
- `after-update` - After update trigger with audit logging
- `before-delete` - Before delete trigger with constraints
- `after-delete` - After delete trigger with cleanup

#### Utility Snippets
- `database` - Database connection annotation
- `meta` - Table metadata block
- `foreign-key` - Foreign key object structure
- `compute` - Computed value with @column references

### 🎨 Syntax Highlighting & Theme Support

- **Rich Syntax Highlighting**: Complete highlighting for all cube language elements
- **Semantic Token Support**: Advanced highlighting based on language semantics
- **Color Customization**: Support for custom color themes
- **Annotation Highlighting**: Special highlighting for `@` annotations
- **Property Highlighting**: Distinct colors for different property types
- **JavaScript Highlighting**: Full JavaScript syntax highlighting in code blocks
- **Comment Support**: Line (`//`) and block (`/* */`) comment highlighting

### 🔧 Auto-Formatting & Code Style

#### Intelligent Formatting
- **Auto-Indentation**: Proper indentation for nested blocks
- **Semicolon Insertion**: Automatically adds missing semicolons
- **Brace Alignment**: Consistent brace formatting
- **Property Alignment**: Aligned property declarations
- **Comment Formatting**: Proper comment indentation

#### Format on Save/Type
- **Auto-Format on Save**: Automatically formats when saving files
- **Auto-Semicolon on Enter**: Adds semicolons when pressing Enter after property values
- **Smart Bracket Pairing**: Automatic closing brackets and quotes
- **Indent Adjustment**: Smart indentation based on context

### 🖱️ Hover Information & Documentation

#### Rich Hover Support
- **Annotation Documentation**: Detailed information about each annotation
- **Data Type Information**: Usage guidelines and examples for each data type
- **Property Documentation**: Explanations for column properties
- **Option Descriptions**: Details about column constraints and options
- **Example Code**: Live examples showing proper usage

#### Interactive Help
- **Syntax Examples**: Shows correct syntax for complex structures
- **Common Patterns**: Displays frequently used patterns
- **Error Resolution**: Suggests fixes for common errors

### ⚙️ Extension Commands

- `Cube: Validate File` - Manually validate the current .cube file
- `Cube: Format Document` - Format the current document with proper indentation
- `Cube: Toggle Validation` - Enable/disable real-time validation
- `Cube: Show Documentation` - Open comprehensive documentation
- `Cube: Create Template` - Generate template files for different use cases

### 🔧 Configuration Options

The extension supports various configuration options:

```json
{
  // Validation settings
  "cube.validation.enabled": true,
  "cube.validation.onSave": true,
  "cube.validation.onType": true,
  
  // Autocompletion settings
  "cube.completion.enabled": true,
  "cube.completion.snippets": true,
  "cube.completion.caseSensitive": false,
  
  // Formatting settings
  "cube.formatting.enabled": true,
  "cube.formatting.insertSemicolons": true,
  "cube.formatting.indentSize": 4,
  "cube.formatting.useSpaces": true,
  
  // Hover settings
  "cube.hover.enabled": true,
  "cube.hover.showExamples": true,
  
  // Diagnostic settings
  "cube.diagnostics.maxProblems": 100,
  "cube.diagnostics.severity": "error"
}
```

## 📖 Usage Guide

### Getting Started

1. **Create a .cube file**: Files with `.cube` extension are automatically recognized
2. **Start with annotations**: Begin typing `@` to see available annotations
3. **Use intelligent completion**: The extension provides context-aware suggestions
4. **Format your code**: Use `Ctrl+Shift+I` (Cmd+Shift+I on Mac) to format
5. **Validate syntax**: Errors are highlighted in real-time

### Context-Aware Completion

The autocompletion system adapts to your current position:

1. **Root Level**: Shows primary annotations (`@database`, `@table`, `@columns`, etc.)
2. **Inside @columns**: Suggests column names and properties
3. **Property Values**: Offers appropriate values based on property type
4. **JavaScript Blocks**: Provides JavaScript autocompletion
5. **Array Values**: Shows valid options for arrays (like `options`)

### Example Usage

```cube
// Database definition
@database("ecommerce_db");

// Table metadata
@meta({
    name: "products";
    description: "Product catalog table";
    version: "1.0";
    author: "Development Team";
});

// Column structure
@columns({
    // Primary key with auto-increment
    id: {
        type: "int";
        options: ["primary", "autoincrement"];
    };
    
    // Product name with constraints
    name: {
        type: "varchar";
        length: "255";
        options: ["not null", "index"];
    };
    
    // Product description
    description: {
        type: "text";
        defaultValue: "";
        options: ["not null"];
    };
    
    // Price with decimal precision
    price: {
        type: "decimal";
        length: "10,2";
        options: ["not null", "unsigned"];
        defaultValue: 0.00;
    };
    
    // Stock quantity
    stock: {
        type: "int";
        defaultValue: 0;
        options: ["not null", "unsigned"];
    };
    
    // Product status enum
    status: {
        type: "enum";
        enumValues: ["active", "inactive", "discontinued"];
        defaultValue: "active";
    };
    
    // Foreign key to categories
    category_id: {
        type: "int";
        options: ["not null"];
        foreign: {
            table: "categories";
            column: "id";
        };
    };
    
    // JSON metadata
    metadata: {
        type: "json";
        defaultValue: {};
    };
    
    // Computed field - availability status
    is_available: {
        type: "boolean";
        value: @compute(() => {
            return @column(stock) > 0 && @column(status) === 'active';
        });
    };
    
    // Computed field - full product info
    display_name: {
        type: "varchar";
        length: "300";
        value: @compute(() => {
            const name = @column(name) || 'Unknown Product';
            const price = @column(price) || 0;
            return `${name} - $${price}`;
        });
    };
    
    // Timestamps
    created_at: {
        type: "timestamp";
        defaultValue: "CURRENT_TIMESTAMP";
    };
    
    updated_at: {
        type: "timestamp";
        defaultValue: "CURRENT_TIMESTAMP";
    };
});

// Before insert trigger
@beforeAdd({
    name: "validateProduct";
    description: "Validate product data before insertion";
    function: ({db, oldData, newData, gdb}) => {
        // Validation logic
        if (!newData.name || newData.name.trim() === '') {
            throw new Error('Product name is required');
        }
        
        if (newData.price < 0) {
            throw new Error('Price cannot be negative');
        }
        
        // Auto-generate SKU if not provided
        if (!newData.sku) {
            newData.sku = `PROD-${Date.now()}`;
        }
        
        console.log('Product validated:', newData.name);
    };
});

// After insert trigger
@afterAdd({
    name: "logProductCreation";
    description: "Log product creation event";
    function: ({db, oldData, newData, gdb}) => {
        // Logging logic
        console.log(`New product created: ${newData.name} (ID: ${newData.id})`);
        
        // Update inventory system
        if (newData.stock > 0) {
            console.log(`Initial stock set to: ${newData.stock}`);
        }
    };
});

// Before update trigger
@beforeUpdate({
    name: "trackProductChanges";
    description: "Track product changes and validate updates";
    function: ({db, oldData, newData, gdb}) => {
        // Change tracking
        const changes = [];
        
        if (oldData.price !== newData.price) {
            changes.push(`Price: ${oldData.price} → ${newData.price}`);
        }
        
        if (oldData.stock !== newData.stock) {
            changes.push(`Stock: ${oldData.stock} → ${newData.stock}`);
        }
        
        if (changes.length > 0) {
            console.log(`Product ${newData.id} changes:`, changes.join(', '));
        }
        
        // Update timestamp
        newData.updated_at = new Date();
    };
});
```

## 🏗️ Architecture & File Structure

```
vscode-extension-snipped/
├── src/                                # Source code
│   ├── completionProvider.ts         # Intelligent autocompletion
│   ├── hoverProvider.ts              # Hover information and documentation
│   ├── diagnosticsProvider.ts        # Validation and error detection
│   ├── formattingProvider.ts         # Code formatting and auto-indentation
│   ├── semanticTokensProvider.ts     # Semantic syntax highlighting
│   └── extension.ts                  # Extension entry point and activation
├── syntaxes/                         # Language grammar
│   └── cube.tmLanguage.json          # TextMate grammar definition
├── snippets/                         # Code snippets
│   └── cube.json                     # Snippet definitions and templates
├── language-configuration.json       # Language configuration (brackets, comments, etc.)
├── package.json                      # Extension manifest and dependencies
└── README.md                         # This documentation
```

### Technical Details

#### Extension Architecture
- **Modular Design**: Each feature is implemented in separate, focused modules
- **TypeScript Implementation**: Fully typed with comprehensive error handling
- **VS Code API Integration**: Leverages the full VS Code extension API
- **Performance Optimized**: Efficient parsing and validation algorithms
- **Memory Efficient**: Minimal memory footprint with smart caching

#### Language Server Features
- **Real-time Parsing**: Continuous syntax analysis as you type
- **Context Management**: Maintains understanding of document structure
- **Error Recovery**: Graceful handling of incomplete or malformed code
- **Incremental Updates**: Only re-parses changed portions for performance

## 🚀 Installation & Development

### For Users

1. **Install from VS Code Marketplace** (when published)
   - Open VS Code
   - Go to Extensions (Ctrl+Shift+X)
   - Search for "Cube Language Support"
   - Click Install

2. **Manual Installation**
   - Download the `.vsix` file from releases
   - Run `code --install-extension cube-language-support.vsix`

### For Developers

1. **Clone and Setup**
   ```bash
   git clone https://github.com/your-org/vscode-cube-extension.git
   cd vscode-cube-extension
   npm install
   ```

2. **Development**
   ```bash
   npm run compile          # Compile TypeScript
   npm run watch           # Watch mode for development
   npm run test           # Run tests
   ```

3. **Testing**
   - Press `F5` in VS Code to launch Extension Development Host
   - Create a `.cube` file to test features
   - Use `Developer: Reload Window` to reload after changes

4. **Building**
   ```bash
   npm run vscode:prepublish  # Prepare for publishing
   vsce package              # Create .vsix package
   ```

## 📋 Requirements & Compatibility

- **VS Code Version**: 1.74.0 or higher
- **Node.js**: 16.x or higher (for development)
- **TypeScript**: 4.9 or higher (for development)
- **Operating Systems**: Windows, macOS, Linux

## 🧪 Testing

The extension includes comprehensive tests:

- **Unit Tests**: Test individual components and functions
- **Integration Tests**: Test feature interactions
- **Syntax Tests**: Validate language grammar
- **Performance Tests**: Ensure optimal performance with large files

Run tests with:
```bash
npm test
```

## 🤝 Contributing

We welcome contributions! Please follow these guidelines:

### Development Process
1. **Fork** the repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes (`git commit -m 'Add amazing feature'`)
4. **Push** to the branch (`git push origin feature/amazing-feature`)
5. **Open** a Pull Request

### Code Standards
- **TypeScript**: Use strict type checking
- **ESLint**: Follow the provided linting rules
- **Testing**: Include tests for new features
- **Documentation**: Update documentation for changes

### Bug Reports
When reporting bugs, please include:
- VS Code version
- Extension version
- Sample `.cube` file demonstrating the issue
- Steps to reproduce
- Expected vs. actual behavior

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- **VS Code Extension API**: For providing the powerful extension framework
- **TextMate Grammar**: For syntax highlighting capabilities
- **TypeScript**: For type safety and development experience
- **DBCube Team**: For domain expertise and requirements

## 📞 Support & Community

- **Issues**: [GitHub Issues](https://github.com/your-org/vscode-cube-extension/issues)
- **Discussions**: [GitHub Discussions](https://github.com/your-org/vscode-cube-extension/discussions)
- **Email**: support@dbcube.com
- **Documentation**: [Full Documentation](https://docs.dbcube.com/vscode-extension)

## 🚢 Changelog

### v1.0.0 - Initial Release
- Complete language support for .cube files
- Intelligent autocompletion with context awareness
- Comprehensive syntax validation and error detection
- Rich syntax highlighting and semantic tokens
- Auto-formatting with semicolon insertion
- Hover information and documentation
- Extensive code snippets library
- Foreign key and enum type support
- JSON data type support
- Real-time validation with detailed error messages

---

**Enjoy coding with Cube Language Support!** 🎉