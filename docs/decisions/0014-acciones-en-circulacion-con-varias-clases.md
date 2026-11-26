# ADR-0014 — Acciones en circulación de empresas con varias clases

- **Fecha:** 2026-11-15
- **Estado:** aceptado (aceptado el 2026-11-16)
- **Afecta a:** DATA §5.3 (`shares_outstanding`), STRATEGY F5–F7 (capitalización y EV), dq

## Contexto
La capitalización (F5, F6 y F7) se calcula como precio × `shares_outstanding`. Este campo sale de `dei:EntityCommonStockSharesOutstanding` (la portada del 10-Q/10-K) o de `us-gaap:CommonStockSharesOutstanding`.

Las empresas con **varias clases de acciones** declaran esas cifras por clase, con una dimensión XBRL. La API `companyfacts` de la SEC **omite los datos con dimensión**, así que para ellas no llega ninguna cifra de acciones en circulación.

Medido en el ensayo en seco del 2026-11-13: **5 de los 224 elegibles no tienen capitalización**. Son META, ABNB, HRL, RL y UHS. Comprobado en `companyfacts` de la SEC el 2026-11-15: ninguna de las cinco tiene una etiqueta de acciones en circulación sin dimensión, solo `WeightedAverageNumberOfSharesOutstandingBasic` y `WeightedAverageNumberOfDilutedSharesOutstanding`.

Consecuencias:
- Las cinco tienen F5, F6 y F7 N/A, así que su bloque de valor se calcula con menos datos o queda N/A, según las reglas de mínimo de STRATEGY.
- En el backtest el sesgo es sistemático: las empresas con varias clases (Alphabet antes de 2014, Meta, Under Armour, News Corp, Fox…) pierden el factor valor.

Antes, el aviso de dq decía «176 empresas sin `shares_outstanding`». Era un falso positivo, ya corregido: miraba el balance de fin de trimestre, mientras que la cifra de la portada lleva la fecha del informe.

## Decisión
Cuando `shares_outstanding` falte, usar como sustituto **`WeightedAverageNumberOfSharesOutstandingBasic` del último trimestre publicado** (`available_date < t`), ajustado por splits desde su presentación, igual que el resto de acciones. El origen queda anotado en `Period.sources` del TTM como `basic_weighted_average`, y dq cuenta cuántas empresas lo usan (`shares_basic_weighted_average`).

Precisión firmada el 2026-11-16: «trimestre» es un periodo publicado de 80 a 100 días. Nunca se usa el ejercicio, el acumulado del año ni un trimestre derivado (una media ponderada no se resta). Como casi ningún 10-K publica el cuarto trimestre por separado (5.894 de 6.354), tras un 10-K se sigue usando el trimestre del último 10-Q. Medido, es más cercano a la portada del 10-K que la media del ejercicio (mediana 0,84 % frente a 1,10 %).

Solo afecta a la capitalización de F5–F7. Las acciones del balance de F8 (condición 7) no cambian.

## Alternativas consideradas
- **Dejarlo como está (N/A).** No sesga hacia arriba, pero quita el factor valor a un grupo concreto y estable de empresas, algunas de las más grandes del índice.
- **Promedio ponderado diluido.** Incluye las opciones y los convertibles, así que sobrestima la capitalización. El básico se parece más a las acciones en circulación.
- **Leer la portada del 10-Q (instancia XBRL) y sumar las clases.** Es exacto y ya existe `EdgarDocuments`, pero hace falta una petición y un análisis del documento por empresa y por informe, en vivo y para todo el histórico desde 2012. Queda como mejora futura si el sustituto da diferencias grandes.
- **Capitalización de Alpaca o de otro proveedor.** No hay histórico point-in-time gratuito.

## Consecuencias
- Las 5 empresas de hoy (y sus equivalentes históricas) vuelven a tener F5, F6 y F7.
- **Error esperado: pequeño.** El promedio básico de un trimestre se separa de las acciones al cierre por las recompras o emisiones de ese trimestre, normalmente menos del 1–2 %.
- Cambia el valor de un dato de entrada de la estrategia, no sus reglas ni umbrales, pero afecta a las puntuaciones. Por eso necesita firma.
- **Vigilar:** el aviso de dq con el número de empresas que usan el sustituto. Y en las empresas con una sola clase, comparar en una muestra el sustituto con `shares_outstanding`. Si la diferencia mediana supera el 2 %, se reconsidera.

## Evidencia
Ensayo en seco de `radar run scoring` con fecha 2026-11-13: 224 elegibles, 5 sin capitalización. Sin backtest: no se ha gastado ninguna prueba.

Medido el 2026-11-16 antes de firmar, con los `companyfacts` del universo histórico (sin backtest). Se comparó el sustituto con la portada (`dei:EntityCommonStockSharesOutstanding`) del mismo informe, en las empresas que publican las dos:

| Comparación | Informes | Mediana | p75 | p90 |
|---|---|---|---|---|
| Media básica del trimestre frente a la portada del 10-Q/10-K | 19.969 | 0,34 % | 0,93 % | 2,21 % |
| Tras un 10-K: trimestre del 10-Q anterior frente a la portada del 10-K | 6.320 | 0,84 % | — | 4,72 % |
| Tras un 10-K: media del ejercicio frente a la portada del 10-K | 6.320 | 1,10 % | — | 5,48 % |

La mediana está muy por debajo del umbral de reconsideración del 2 % y es estable por año (0,21–0,57 % entre 2009 y 2026). Hay 444 informes con más de un 10 % de diferencia, concentrados en casos explicables: Carnival (estructura dual plc/corp), PG&E (ampliaciones de 2020) y empresas con emisiones o recompras grandes dentro del trimestre.

Empresas del universo histórico sin cifra de portada que pasan a tener capitalización: HRL, MKC, GHC, UHS, LEN, EL, LXK y RL, además de META y ABNB.
