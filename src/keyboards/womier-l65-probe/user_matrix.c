#include "kbdef.h"
#include "user_matrix.h"

/* No column is driven and no row is read, so no key is ever reported. */
void user_matrix_cols_deselect_all(void) {}
void user_matrix_col_select(uint8_t col) { (void)col; }
void user_matrix_col_deselect(uint8_t col) { (void)col; }
void user_matrix_scan_pre(void) {}
void user_matrix_scan_post(void) {}
void user_matrix_sinks_off(void) {}

uint8_t user_matrix_read_rows(void)
{
    return 0xFF;
}
