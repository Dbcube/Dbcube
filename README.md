# Cube Language Support

A comprehensive Visual Studio Code extension that provides complete language support for `.cube` files with advanced syntax highlighting, intelligent validation, and contextual auto-completion.

## 🚀 Features

### 📝 **Intelligent Syntax Highlighting**
- **Context-aware highlighting**: Different colors for keys (`name`, `description`, `function`) vs properties (`type`, `length`, `options`)
- **Decorator highlighting**: All cube decorators are properly highlighted with distinct colors
- **Enhanced readability**: Improved visual distinction between different code elements

### 🎯 **Contextual Auto-completion**
- **File-type specific suggestions**: Only shows relevant decorators based on your current file type
  - `*.trigger.cube`: `@database`, `@table`, `@beforeAdd`, `@afterAdd`, `@beforeUpdate`, `@afterUpdate`, `@beforeDelete`, `@afterDelete`
  - `*.seeder.cube`: `@database`, `@table`, `@fields`, `@dataset`
  - `*.table.cube`: `@database`, `@meta`, `@columns`, `@compute`, `@column`
- **Smart snippets**: Complete code structures generated automatically
- **Cross-reference completion**: Suggests existing databases, tables, and column names from your workspace
- **Property completion**: Contextual suggestions for column types, options, and more

### 🔍 **Real-time Validation**
- **Schema validation**: Ensures all references between files are valid
- **Duplicate detection**: Warns about duplicate table definitions
- **Required field validation**: Checks for mandatory decorators and keys
- **Cross-file validation**: Validates that referenced databases and tables exist
- **Type checking**: Validates data types in seeder datasets

### 📁 **File Types Supported**

#### 🔧 **Table Definition Files** (`*.table.cube`)
Define database table schemas with columns, types, and constraints.

```javascript
@database("myapp");

@meta({
    name: "users";
    description: "User accounts table";
});

@columns({
    id: {
        type: "int";
        options: ["primary", "autoincrement"];
    };
    name: {
        type: "varchar";
        length: "255";
        options: ["not null"];
    };
    email: {
        type: "varchar";
        length: "255";
        options: ["not null", "unique"];
    };
});
```

#### 🌱 **Seeder Files** (`*.seeder.cube`)
Define test data for your database tables.

```javascript
@database("myapp");
@table("users");

@fields("name", "email");

@dataset(
    ("John Doe", "john@example.com"),
    ("Jane Smith", "jane@example.com"),
    ("Bob Wilson", "bob@example.com")
);
```

#### ⚡ **Trigger Files** (`*.trigger.cube`)
Define database triggers with custom logic.

```javascript
@database("myapp");
@table("users");

@beforeAdd({
    name: "ValidateUserEmail";
    description: "Validates email format before adding user";
    function: ({db, oldData, newData, gdb}) => {
        if (!newData.email.includes("@")) {
            throw new Error("Invalid email format");
        }
    };
});

@afterAdd({
    name: "LogUserCreation";
    description: "Logs when a new user is created";
    function: ({db, oldData, newData, gdb}) => {
        console.log(`New user created: ${newData.name}`);
    };
});
```

## 🛠️ Installation

### Method 1: From Release (Recommended)
1. Download the latest `.vsix` file from the [releases page](https://github.com/yourusername/cube-language-support/releases)
2. Open Visual Studio Code
3. Press `Ctrl+Shift+P` (or `Cmd+Shift+P` on Mac)
4. Type "Extensions: Install from VSIX..."
5. Select the downloaded `.vsix` file

### Method 2: From Source
```bash
# Clone the repository
git clone https://github.com/yourusername/cube-language-support.git
cd cube-language-support

# Install dependencies
npm install

# Compile the extension
npm run compile

# Package the extension
npx vsce package

# Install the packaged extension
code --install-extension cube-lang-0.0.1.vsix
```

## 📋 Requirements

- **Visual Studio Code** version 1.74.0 or higher
- **Node.js** 16.x or higher (for development)

## 🎨 Syntax Highlighting

The extension provides rich syntax highlighting for:

- **Decorators**: `@database`, `@table`, `@fields`, etc.
- **Keys**: Special highlighting for `name`, `description`, `function`
- **Properties**: `type`, `length`, `options`, `value`
- **Strings**: Double and single quoted strings
- **Numbers**: Numeric literals
- **Comments**: Single-line (`//`) and multi-line (`/* */`)
- **Functions**: Arrow functions and regular functions
- **Arrays and Objects**: Proper bracket and brace highlighting

## 🔧 Validation Rules

### Table Files (`*.table.cube`)
- ✅ Required decorators: `@database`, `@meta`, `@columns`
- ✅ Each decorator must appear exactly once
- ✅ `@meta` must contain `name` and `description`
- ❌ No duplicate table definitions allowed
- ❌ Only specific decorators allowed

### Seeder Files (`*.seeder.cube`)
- ✅ Required decorators: `@database`, `@table`, `@fields`, `@dataset`
- ✅ Each decorator must appear exactly once
- ✅ Referenced database and table must exist
- ✅ Field names must match table columns
- ✅ Dataset values must match field count
- ❌ No unauthorized decorators allowed

### Trigger Files (`*.trigger.cube`)
- ✅ Required decorators: `@database`, `@table`
- ✅ At least one trigger decorator required
- ✅ Each trigger must have `name`, `description`, `function`
- ✅ No duplicate trigger types per file
- ✅ Referenced database and table must exist
- ❌ Only trigger-specific keys allowed

## ⚙️ Extension Settings

Currently, this extension contributes no settings. All features work out of the box with intelligent defaults.

## 🐛 Known Issues

- Large workspaces (500+ `.cube` files) may experience slower initial loading
- Cross-file validation requires all table definitions to be saved first

## 📝 Release Notes

### 0.0.1

**Initial Release**
- ✨ Complete syntax highlighting for `.cube` files
- 🎯 Contextual auto-completion and IntelliSense
- 🔍 Real-time validation and error reporting
- 📁 Support for table, seeder, and trigger file types
- 🚀 Cross-file reference validation
- 💡 Hover documentation for all decorators
- 📋 Rich code snippets for common patterns

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

### Development Setup

```bash
# Clone and setup
git clone https://github.com/yourusername/cube-language-support.git
cd cube-language-support
npm install

# Development
npm run compile     # Compile TypeScript
npm run watch      # Watch for changes
npm run package    # Create VSIX package
```

### Testing

```bash
# Run extension in development
# Press F5 in VS Code to launch Extension Development Host
```

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🙏 Acknowledgments

- Built with the [VS Code Extension API](https://code.visualstudio.com/api)
- Powered by [TextMate grammars](https://macromates.com/manual/en/language_grammars) for syntax highlighting
- Uses [TypeScript](https://www.typescriptlang.org/) for robust development

## 📞 Support

If you encounter any issues or have feature requests:

1. Check the [existing issues](https://github.com/yourusername/cube-language-support/issues)
2. Create a [new issue](https://github.com/yourusername/cube-language-support/issues/new) with detailed information
3. Include your VS Code version and sample `.cube` files if relevant

---

**Enjoy coding with Cube Language Support!** 🎉
