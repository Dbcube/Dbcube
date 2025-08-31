# Cube Language Support

Una extensión completa de VS Code para archivos `.cube` con soporte avanzado de autocompletado, validación sintáctica, resaltado de sintaxis y más.

## 🚀 Características

### ✨ Autocompletado Inteligente

- **Autocompletado contextual**: El autocompletador analiza el contexto actual y sugiere las opciones más relevantes
- **Snippets inteligentes**: Templates completos para tablas, seeders, triggers y más
- **Anotaciones automáticas**: Autocompletado de todas las anotaciones `@` disponibles
- **Tipos de datos**: Sugerencias automáticas de tipos de datos y sus propiedades
- **Opciones de columnas**: Autocompletado de restricciones y opciones de columnas
- **Funciones JavaScript**: Autocompletado dentro de bloques de JavaScript
- **Valores por defecto**: Sugerencias de valores comunes para campos

### 🎯 Funcionalidades Principales

#### Anotaciones Soportadas

- `@database` - Definir conexión de base de datos
- `@table` - Referenciar tabla objetivo
- `@meta` - Metadatos de tabla
- `@columns` - Definir estructura de columnas
- `@fields` - Campos para seeders
- `@dataset` - Datos para seeders
- `@beforeAdd` / `@afterAdd` - Triggers de inserción
- `@beforeUpdate` / `@afterUpdate` - Triggers de actualización
- `@beforeDelete` / `@afterDelete` - Triggers de eliminación
- `@compute` - Campos calculados
- `@column` - Referencia a columnas

#### Tipos de Datos Soportados

- `varchar`, `int`, `string`, `text`
- `boolean`, `date`, `datetime`, `timestamp`
- `decimal`, `float`, `double`
- `json`, `blob`

#### Opciones de Columnas

- `primary`, `autoincrement`
- `not null`, `null`, `unique`
- `index`, `foreign key`, `check`
- `default`

### 📝 Snippets Disponibles

#### Tablas

- `table-template` - Template básico de tabla
- `complete-table` - Tabla completa con campos comunes
- `user-table` - Tabla de usuarios con campos típicos
- `product-table` - Tabla de productos con campos comerciales

#### Seeders

- `seeder-template` - Template básico de seeder
- `user-seeder` - Seeder de usuarios con datos de ejemplo
- `product-seeder` - Seeder de productos con datos de ejemplo

#### Triggers

- `trigger-template` - Template básico de trigger
- `before-add` - Trigger antes de insertar con validación
- `after-add` - Trigger después de insertar con logging
- `before-update` - Trigger antes de actualizar con validación
- `after-update` - Trigger después de actualizar con logging
- `before-delete` - Trigger antes de eliminar con validación
- `after-delete` - Trigger después de eliminar con limpieza

#### Campos Calculados

- `compute` - Campo calculado básico
- `full-name` - Nombre completo calculado
- `price-tax` - Precio con impuestos

#### Elementos Individuales

- `database` - Conexión de base de datos
- `table` - Referencia de tabla
- `meta` - Metadatos
- `columns` - Definición de columnas
- `column` - Columna individual
- `primary-key` - Clave primaria
- `timestamps` - Columnas de timestamps
- `fields` - Definición de campos
- `dataset` - Definición de dataset
- `column-ref` - Referencia a columna

### 🔧 Comandos Disponibles

- `Cube: Validate File` - Validar archivo .cube actual
- `Cube: Format Document` - Formatear documento .cube

### ⚙️ Configuración

La extensión incluye configuraciones opcionales:

```json
{
  "cube.validation.enabled": true,
  "cube.autocompletion.enabled": true,
  "cube.hover.enabled": true
}
```

## 📖 Uso

### Autocompletado Contextual

El autocompletador es completamente contextual y se adapta a tu posición actual en el código:

1. **Anotaciones**: Escribe `@` para ver todas las anotaciones disponibles
2. **Dentro de @columns**: Obtén sugerencias de nombres de columnas comunes y propiedades
3. **Tipos de datos**: Al escribir `type:`, obtén sugerencias de tipos de datos
4. **Opciones**: Al escribir `options:`, obtén sugerencias de restricciones
5. **JavaScript**: Dentro de funciones, obtén autocompletado de JavaScript
6. **Templates**: En líneas vacías, obtén templates completos

### Ejemplo de Uso

```cube
@database("my_app_db");

@meta({
    name: "users";
    description: "Tabla de usuarios";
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
    full_name: {
        type: "varchar";
        length: "200";
        value: @compute(() => {
            const firstName = @column(first_name) || '';
            const lastName = @column(last_name) || '';
            return firstName + ' ' + lastName;
        });
    };
});

@beforeAdd({
    name: "validateUser";
    description: "Validar usuario antes de insertar";
    function: ({db, oldData, newData, gdb}) => {
        if (!newData.email) {
            throw new Error('Email es requerido');
        }
        newData.created_at = new Date();
        console.log('Usuario validado:', newData);
    };
});
```

## 🎨 Características de Sintaxis

- **Resaltado de sintaxis** completo para archivos .cube
- **Indentación automática** para bloques de código
- **Plegado de código** para anotaciones
- **Pares de llaves** automáticos
- **Comentarios** soportados (`//` y `/* */`)

## 🔍 Validación

La extensión incluye validación sintáctica que detecta:

- Anotaciones inválidas
- Sintaxis incorrecta
- Estructura de bloques mal formada
- Errores en tipos de datos

## 📁 Estructura de Archivos

```
vscode-extension-snipped/
├── src/
│   ├── completionProvider.ts    # Autocompletador inteligente
│   ├── hoverProvider.ts         # Información al pasar el mouse
│   ├── diagnosticsProvider.ts   # Validación y diagnósticos
│   ├── formattingProvider.ts    # Formateo de código
│   ├── semanticTokensProvider.ts # Tokens semánticos
│   └── extension.ts             # Punto de entrada
├── syntaxes/
│   └── cube.tmLanguage.json     # Definición de sintaxis
├── snippets/
│   └── cube.json                # Snippets y templates
├── language-configuration.json  # Configuración del lenguaje
└── example.cube                 # Archivo de ejemplo completo
```

## 🚀 Instalación

1. Clona este repositorio
2. Ejecuta `npm install`
3. Ejecuta `npm run compile`
4. Presiona `F5` en VS Code para ejecutar la extensión

## 📝 Licencia

MIT License - ver [LICENSE](LICENSE) para más detalles.

## 🤝 Contribuciones

Las contribuciones son bienvenidas. Por favor, abre un issue o pull request para sugerencias y mejoras.

## 📞 Soporte

Para soporte y preguntas, contacta al equipo de DBCube en support@dbcube.com
