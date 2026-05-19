const mysql = require('mysql2/promise');

const db = mysql.createPool({
    host: process.env.DB_HOST || 'database',
    user: process.env.DB_USER || 'gasuser',
    password: process.env.DB_PASSWORD || 'gaspassword',
    database: process.env.DB_NAME || 'ft_gas',
    waitForConnections: true,
    connectionLimit: 10
});

module.exports = db;