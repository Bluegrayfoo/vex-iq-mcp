#include <apriltag.h>
#include <tagStandard41h12.h>
#include <stdio.h>
#include <string.h>

// Called only by the frame decoder's single input loop.
const char *rho_detect_tags(unsigned char *pixels, int width, int height) {
    static apriltag_detector_t *detector;
    static char json[8192];
    if (!detector) {
        detector = apriltag_detector_create();
        apriltag_detector_add_family_bits(detector, tagStandard41h12_create(), 0);
        detector->quad_decimate = 1.0;
    }
    image_u8_t image = {.width = width, .height = height, .stride = width, .buf = pixels};
    zarray_t *detections = apriltag_detector_detect(detector, &image);
    size_t used = 1;
    json[0] = '[';
    for (int i = 0; i < zarray_size(detections); i++) {
        apriltag_detection_t *d;
        zarray_get(detections, i, &d);
        if (d->decision_margin < 25 || sizeof(json) - used < 256) continue;
        int n = snprintf(json + used, sizeof(json) - used,
            "%s{\"id\":%d,\"margin\":%.1f,\"corners\":[[%.3f,%.3f],[%.3f,%.3f],[%.3f,%.3f],[%.3f,%.3f]]}",
            used > 1 ? "," : "", d->id, d->decision_margin,
            d->p[0][0], d->p[0][1], d->p[1][0], d->p[1][1],
            d->p[2][0], d->p[2][1], d->p[3][0], d->p[3][1]);
        if (n > 0) used += (size_t)n;
    }
    strcpy(json + used, "]");
    apriltag_detections_destroy(detections);
    return json;
}
