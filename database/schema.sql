-- Tablas requeridas en PostgreSQL para consistencia ACID transaccional

-- 1. Tabla de usuarios (con ID de tipo UUID)
CREATE TABLE IF NOT EXISTS usuarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    nombre_completo VARCHAR(255) NOT NULL,
    pais VARCHAR(100) DEFAULT 'Colombia',
    direccion JSONB,
    creado_en TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Tabla de pedidos (con ID de tipo UUID y referencia a usuario_id UUID)
CREATE TABLE IF NOT EXISTS pedidos (
    pedido_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_id UUID NOT NULL,
    estado VARCHAR(20) NOT NULL CHECK (estado IN ('pendiente','pagado','enviado','entregado','cancelado')),
    total NUMERIC(12,2) NOT NULL,
    moneda CHAR(3) DEFAULT 'COP',
    direccion JSONB NOT NULL,
    creado_en TIMESTAMPTZ DEFAULT NOW(),
    actualizado_en TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Tabla de items_pedido (con ID de tipo UUID y FK a pedidos.pedido_id)
CREATE TABLE IF NOT EXISTS items_pedido (
    item_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pedido_id UUID NOT NULL REFERENCES pedidos(pedido_id) ON DELETE CASCADE,
    producto_sku VARCHAR(50) NOT NULL,
    nombre VARCHAR(255) NOT NULL,
    cantidad INT NOT NULL CHECK (cantidad > 0),
    precio_unit NUMERIC(12,2) NOT NULL
);

-- 4. Tabla de pagos (con ID de tipo UUID y FK a pedidos.pedido_id)
CREATE TABLE IF NOT EXISTS pagos (
    pago_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pedido_id UUID NOT NULL REFERENCES pedidos(pedido_id),
    metodo VARCHAR(30) NOT NULL,
    estado VARCHAR(20) NOT NULL CHECK (estado IN ('aprobado','rechazado','pendiente','reembolsado')),
    referencia VARCHAR(100),
    monto NUMERIC(12,2) NOT NULL,
    procesado_en TIMESTAMPTZ DEFAULT NOW()
);

-- Índices de optimización en PostgreSQL
CREATE INDEX IF NOT EXISTS idx_pedidos_usuario ON pedidos(usuario_id);
CREATE INDEX IF NOT EXISTS idx_items_pedido_relacion ON items_pedido(pedido_id);
CREATE INDEX IF NOT EXISTS idx_pagos_pedido ON pagos(pedido_id);
CREATE INDEX IF NOT EXISTS idx_usuarios_email ON usuarios(email);
