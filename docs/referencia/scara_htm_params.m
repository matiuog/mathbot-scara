%% SCARA_HTM_PARAMS  Parametros del SCARA de How To Mechatronics (Dejan, 2020)
% Ejecutar ANTES de abrir/simular scara_htm_sim.slx. Crea en el workspace:
%   P        estructura numerica con todos los parametros (la usan los bloques)
%   ref_xyz  referencia XYZ con tiempo (bloque From Workspace)
%   ROSA     rosa de referencia densa, para la metrica de 100 puntos
%
% Etiquetas de origen de cada valor:
%   [ART]  articulo oficial howtomechatronics.com (SCARA robot, 2020)
%   [INO]  codigo Arduino original del autor (constantes y homing)
%   [PDE]  codigo Processing original del autor (GUI e IK)
%   [CALC] derivado de los anteriores
%   [PROY] requisito del proyecto MATHBOT
%   [STL]  medido sobre las 33 piezas STL originales del autor (carpeta stl/)
%   [EST]  ESTIMADO: el autor no lo publica. Reemplazar por medicion
%          (bascula, calibrador) o por el STEP del paquete oficial.
%   [VERIF] recordado del codigo original; confirmar con el .ino/.pde
%           del paquete descargado antes de usarlo en un informe.

P = struct();
P.Ts = 1e-3;                       % s, periodo del firmware simulado

%% ---------------- Geometria ----------------
P.geo.L1 = 228;                    % mm, J1->J2            [PDE] L1 = 228
P.geo.L2 = 136.5;                  % mm, J2->J3            [PDE] L2 = 136.5
                                   % [STL] L1 y L2 coinciden con los asientos de rodamiento de las
                                   % piezas Arm 1 (J1->J2 = 228) y Arm 2 Cover (J2->J3 = 136.5)
P.geo.ZC0 = 158.5;                 % mm, altura del fondo del brazo 1 sobre la base con z = 0.
                                   % [STL] apilado de piezas; el tope superior (z = 170) es el
                                   % motor J2 tocando la tapa superior. Calibrar con el robot armado.
P.geo.punta_rel = -210;            % mm, punta del lapiz respecto al fondo del brazo 1 [STL + lapiz EST]
P.geo.herr_off = [0 0];            % mm, punta respecto al eje J3 (0 = lapiz centrado) [EST]

%% ---------------- Transmision ----------------
P.tr.pasos_rev = 200;              % NEMA 17, 1.8 grados/paso
P.tr.micro = 4;                    % 1/4 de paso (jumpers CNC shield) [ART]
P.tr.N = [20 16 4.5];              % J1 20:1 (2 etapas), J2 16:1 (2 etapas) [ART]
                                   % J3 20T->90T = 4.5:1 (el texto dice 4:1; el autor
                                   % confirma 4.5 en comentarios y el .ino usa 10 pasos/grado)
P.tr.paso_tornillo = 8;            % mm/rev, husillo T8 de avance 8 mm [CALC: 100 pasos/mm]
P.tr.spu = [44.444444 35.555555 10 100]; % pasos/grado (J1..J3), pasos/mm (Z) [INO]
P.tr.eta = [0.95^2 0.95^2 0.95 0.5];     % eficiencia correas (por etapa) y husillo [EST]
P.tr.backlash_deg = [0.3 0.3 0.5]; % holgura en la articulacion (correas+acoples) [EST: medir]

% Comprobacion de coherencia articulo <-> codigo
spu_calc = [P.tr.pasos_rev*P.tr.micro/360*P.tr.N, P.tr.pasos_rev*P.tr.micro/P.tr.paso_tornillo];
assert(max(abs(spu_calc - P.tr.spu)) < 1e-3, 'Reducciones y pasos/unidad no coinciden');

%% ---------------- Firmware (Arduino UNO + CNC shield + A4988 + AccelStepper) ----------------
P.fw.modo = 2;                     % 1 = firmware ORIGINAL: posiciones guardadas, punto a punto,
                                   %     cada motor con su propio perfil (no sincronizados)
                                   % 2 = streaming continuo de la trayectoria (firmware modificado)
P.fw.vmax = [4000 4000 4000 4000]; % pasos/s   setMaxSpeed() en setup()      [VERIF]
P.fw.amax = [2000 2000 2000 2000]; % pasos/s^2 setAcceleration() en setup()  [VERIF]
P.fw.Kp = 40;                      % 1/s, correccion de posicion del modo 2 [diseno]
P.fw.redondeo_grados = 0;          % 1 = como la GUI original: round() a grados/mm enteros [PDE]
P.fw.home_pasos = [0 0 0 10000];   % pasos tras homing (moveTo(0) y Z a 10000) [INO]
P.fw.finales_pasos = [-3955 -5420 -1662 17000]; % setCurrentPosition() al tocar cada final [INO]
P.fw.lim = [-89 266; -152.4 150; -162 162; 0 170]; % limites de trabajo (J en grados, Z en mm)
                                   % J1 y J2 inferiores = posicion de sus finales de carrera
                                   % (-3955/44.44 = -89.0 y -5420/35.56 = -152.4 grados) [INO]
                                   % resto: rangos de los sliders de la GUI [VERIF]
P.fw.limitar = 1;                  % 1 = el firmware recorta cada comando a P.fw.lim (limite por
                                   %     software, recomendado: evita forzar el brazo contra el tope)
                                   % 0 = sin limite, como el .ino original (no se puede recrear el
                                   %     choque fisico; solo se cuenta en la grafica de banderas)

%% ---------------- Motores (NEMA 17) ----------------
P.mot.Th  = [0.40 0.40 0.13 0.40]; % N*m, par de retencion. J3 usa un NEMA 17 corto [ART]
                                   % valores tipicos 17HS4401 / motor corto [EST: usar ficha real]
P.mot.Jr  = [54 54 20 54]*1e-7;    % kg*m^2, inercia de rotor (g*cm^2 * 1e-7) [EST]
P.mot.rpm_esq = 300;               % rpm hasta donde el par util se mantiene [EST]
P.mot.rpm_max = 1200;              % rpm donde cae a 25 %  (12 V, A4988)     [EST]
P.mot.f_util = 0.7;                % par util / par de retencion a baja velocidad [EST]
P.mot.FS_min = 2;                  % factor de seguridad recomendado para no perder pasos

%% ---------------- Masas e inercias [STL] ----------------
% Calculadas integrando las mallas STL reales del autor (scara_htm_piezas.m), con PLA de
% 1240 kg/m^3 y 50 % de relleno efectivo (perimetros + 30 % cubic). Da 1.21 kg de PLA en total,
% dentro de los 1-1.5 kg que reporta el autor. Motores, varillas y rodamientos con masas de catalogo.
% Lo unico estimado es el relleno: pesar las piezas impresas y ajustar si difiere.
P.mas.m1  = 0.869;  P.mas.lc1 = 74.4; P.mas.I1 = 9.73e-3; % carro: plataforma Z + Arm 1 + motor J2 + LM10UU
P.mas.m2  = 0.533;  P.mas.lc2 = 64.0; P.mas.I2 = 2.72e-3; % brazo 2: Arm 2 + tapa + acople J2 + motor J3
P.mas.m3  = 0.192;  P.mas.I3  = 6.0e-5;                   % herramienta: acople J3 + pinza + MG996R + lapiz
P.mas.carga = 0;                                          % kg extra en la pinza (el lapiz ya esta en m3).
                                                          % Usar 0.070 para la prueba de manipulacion [PROY]
P.mas.m_carro_extra = 0;                                  % todo lo que sube con Z ya esta en m1..m3
P.mas.Icol = 3.35e-3;                                     % kg*m^2, columna Z respecto al eje J1
                                                          % (varillas, husillo, motor Z, placas, polea 110T)
%% ---------------- Friccion [EST] ----------------
P.fric.b  = [0.002 0.002 0.0005];  % N*m*s/rad, viscosa en J1..J3
P.fric.tc = [0.05 0.05 0.01];      % N*m, Coulomb en J1..J3 (rodamientos axiales + radial)
P.fric.Fz = 5;                     % N, Coulomb de 4 LM10UU sobre varillas

%% ---------------- Trayectoria: rosa del Avance I (Modelo B, rosa anisotropa) ----------------
% x(u) = A*cos(3(u - pi/3))*cos(u)  ->  x_robot = -3.914*cos(3u)*cos(u) + 16   [cm]
% y(u) = B*cos(3(u - pi/3))*sin(u)  ->  y_robot = -5.303*cos(3u)*sin(u)        [cm],  u en [0, pi]
P.ref.a = 86.97;  P.ref.b = 117.84;  % mm, A = 8.697 cm y B = 11.784 cm  [Avance I]
P.ref.fase_deg = 60;               % fase pi/3 (el ajuste numerico dio 59.8)  [Avance I]
P.ref.lambda = 1;                  % ESCALA REAL: la rosa mide lo mismo que en la hoja (13.6 x 20.7 cm)
P.ref.offset = [221.8 0];          % mm, origen de la rosa (x0*, y0*) = DISENO OPTIMO (Avance II).
                                   % Resultado de scara_htm_optimizacion: minimiza la sensibilidad
                                   % del error <||J||^2> sujeto a |J2| <= 152.4 - 5 grados (KKT con
                                   % la restriccion activa: x0* = R(147.4) + A = 134.83 + 86.97).
                                   % Antes del ajuste: [250 0] (maxima destreza).
                                   % Avance I (provisional): lambda = 0.45 y [160 0] con T_rosa = 20.
P.ref.margen_J2 = 5;               % grados de margen al final de carrera de J2 usados en el optimo
P.ref.T_rosa  = 41;                % s. Tiempo minimo con amax = 2000 pasos/s^2: 36.3 s (escala
                                   % q'' ~ 1/T^2); se usa T = Tmin/sqrt(0.8) -> aceleracion <= 80 %.
                                   % Alternativa: P.fw.amax = 6000*[1 1 1 1] y T_rosa = 25.
P.ref.T_aprox = 4;                 % s, movimiento articular home <-> inicio
P.ref.T_z     = 3;                 % s, bajar/subir el lapiz
P.ref.T_espera = 2;                % s, espera inicial (la GUI fija phi = -90 al primer IK)
P.ref.z_dibujo = -(P.geo.ZC0 + P.geo.punta_rel);     % mm de Z con el lapiz tocando la hoja: 51.5 [STL: calibrar]
P.ref.z_seguro = P.ref.z_dibujo + 20;                % mm, lapiz levantado
P.ref.modo1_npuntos = 100;         % posiciones guardables en el firmware original [VERIF: arreglos de 100]

%% ---------------- Metrica del proyecto ----------------
P.metr.N = 100;                    % puntos equiespaciados en arco [PROY]
P.metr.tol = 4.5;                  % mm                           [PROY]
P.metr.aciertos_min = 90;          % 90 %                         [PROY]

%% ---------------- Referencia ----------------
[ref_xyz, P, ROSA] = scara_htm_referencia(P);
fprintf('SCARA HTM: parametros listos. Modo firmware %d, rosa %.0f mm en %.0f s, Tfin = %.1f s\n', ...
    P.fw.modo, ROSA.L, P.ref.T_rosa, P.Tfin);
clear spu_calc
