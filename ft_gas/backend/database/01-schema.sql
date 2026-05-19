CREATE TABLE IF NOT EXISTS brands (
    id INT PRIMARY KEY,
    name VARCHAR(100) NOT NULL
);

CREATE TABLE IF NOT EXISTS districts (
    id INT PRIMARY KEY,
    name VARCHAR(100) NOT NULL
);

CREATE TABLE IF NOT EXISTS station_types (
    id INT PRIMARY KEY,
    name VARCHAR(100) NOT NULL
);

CREATE TABLE IF NOT EXISTS gas_stations (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(255) NOT NULL,
    brand VARCHAR(100) NOT NULL,       -- e.g., "Galp", "Repsol", "BP"
    address VARCHAR(255) NOT NULL,
    city VARCHAR(100) NOT NULL,
    district VARCHAR(100) NOT NULL,    -- Portuguese districts
    postal_code VARCHAR(10),
    latitude DECIMAL(10, 8),           -- For map positioning
    longitude DECIMAL(11, 8),          -- For map positioning
    phone VARCHAR(20),
    services JSON,                     -- Store array of services (shop, car wash, etc.)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS fuel_types (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(100) NOT NULL,  -- e.g., "Gasoline 95", "Diesel", "GPL"
    code VARCHAR(10) NOT NULL UNIQUE,   -- e.g., "G95", "DSL", "GPL"
    unit VARCHAR(20)          -- e.g., "L", "m³"
);

CREATE TABLE fuel_prices (
    id INT PRIMARY KEY AUTO_INCREMENT,
    station_id INT NOT NULL,
    fuel_type_id INT NOT NULL,
    price DECIMAL(5,3) NOT NULL,       -- Price in euros (e.g., 1.589)
    date_recorded DATE NOT NULL,
    -- time_recorded TIME NOT NULL,
    -- source VARCHAR(50),                -- How price was obtained (API, manual, etc.)
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    
    FOREIGN KEY (station_id) REFERENCES gas_stations(id) ON DELETE CASCADE,
    FOREIGN KEY (fuel_type_id) REFERENCES fuel_types(id),
    
    -- Ensure one price per station per fuel type per day
    UNIQUE KEY unique_daily_price (station_id, fuel_type_id, date_recorded)
);

CREATE TABLE IF NOT EXISTS fuel_price_averages (
    fuel_type_id INT PRIMARY KEY,
    fuel_type VARCHAR(100) NOT NULL,
    avg_price DECIMAL(5,3) NOT NULL,
    station_count INT NOT NULL,
    computed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (fuel_type_id) REFERENCES fuel_types(id)
);